"""합성 한국어 질문으로 가게별 공개 원문 검색을 비교해요."""
import argparse
from collections import Counter
from contextlib import contextmanager
from functools import partial
from itertools import product
import json
import math
import os
from pathlib import Path
import re
import time
import unicodedata
import urllib.error
import urllib.request
import uuid


FIXTURE = Path(__file__).parent / 'fixtures/store-rag.json'
QDRANT = 'http://127.0.0.1:6333'
MODEL = 'text-embedding-3-small'
SHORTLIST = 3
MANUAL = re.compile(r'(제|내|저의)\s*(예약|주문|결제)|(환불|취소|변경|바꿔)\s*(해\s*)?(줘|주세)')
STOP = {'어디', '어디에', '어느', '어떻게', '있나요', '인가요', '하나요', '알려주세요', '주세요', '돼요'}
DETAILS = (('요금', '비용', '돈이', '무료', '얼마', '유료', '주차비'), ('택배', '배송'), ('해외', '국제'),
           ('할인',), ('비밀번호', '암호'), ('돌봄', '돌봐', '돌보'), ('시간표',))
RENTAL_ITEM = re.compile(r'([가-힣a-z0-9]+?)(?:[을를]\s*(?:빌리|빌려|빌릴|대여)|\s+대여)')


def normalize(text):
    return unicodedata.normalize('NFKC', text).casefold().strip()


def tokens(text):
    result = Counter()
    for word in re.findall(r'[가-힣]+|[a-z0-9]+', normalize(text)):
        if word in STOP or len(word) < 2:
            continue
        result[word] += 1
        if len(word) > 2 and '가' <= word[0] <= '힣':
            for i in range(len(word) - 1):
                result[word[i:i + 2]] += 1
    return result


def request(url, body=None, method=None, headers=None):
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={'Content-Type': 'application/json', **(headers or {})})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.load(response)


def openai_embeddings(texts, model):
    response = request('https://api.openai.com/v1/embeddings',
                       {'model': model, 'dimensions': 1536, 'input': texts},
                       headers={'Authorization': 'Bearer ' + os.environ['OPENAI_API_KEY']})
    print(json.dumps({'model': response['model'], 'inputs': len(texts), 'tokens': response['usage']['total_tokens']}))
    return [item['embedding'] for item in sorted(response['data'], key=lambda item: item['index'])]


def point_id(store, source, revision):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f'reserve:store-rag:{store}/{source}/{revision}'))


class StoreCorpus:
    def __init__(self, documents):
        self.docs = {point_id(d['store'], d['source'], d['revision']): d for d in documents}
        self.terms = {pid: tokens(d['title'] + ' ' + d['body']) for pid, d in self.docs.items()}
        self.df = Counter(term for counts in self.terms.values() for term in counts)
        self.terms_by_id = {term: index for index, term in enumerate(sorted(self.df))}
        self.mean_length = sum(t.total() for t in self.terms.values()) / max(len(self.docs), 1)

    def idf(self, term):
        count = self.df[term]
        return math.log1p((len(self.docs) - count + 0.5) / (count + 0.5))

    def sparse(self, weights):
        items = sorted((self.terms_by_id[t], w) for t, w in weights.items() if t in self.terms_by_id)
        return {'indices': [i for i, _ in items], 'values': [w for _, w in items]}

    def passage(self, pid):
        counts = self.terms[pid]
        norm = 1.2 * (0.25 + 0.75 * counts.total() / self.mean_length)
        return self.sparse({term: tf * 2.2 / (tf + norm) for term, tf in counts.items()})

    def coverage(self, query_terms, document_terms):
        total = sum(self.idf(t) for t in query_terms)
        return sum(self.idf(t) for t in query_terms if t in document_terms) / total if total else 0

    def exact(self, question):
        title = normalize(question)
        return [pid for pid, doc in self.docs.items() if normalize(doc['title']) == title]


@contextmanager
def collection(dimensions):
    url = QDRANT + '/collections/reserve_store_rag_eval_' + uuid.uuid4().hex
    vectors = {'dense': {'size': dimensions, 'distance': 'Cosine'}} if dimensions else {}
    request(url, {'vectors': vectors, 'sparse_vectors': {'bm25': {}}}, 'PUT')
    try:
        yield url
    finally:
        request(url, method='DELETE')


def publication_filter(store, corpus):
    return {'must': [{'key': 'store', 'match': {'value': store}},
                     {'key': 'visibility', 'match': {'value': 'public'}}, {'has_id': list(corpus.docs)}]}


def search(url, mode, scope, sparse, dense):
    legs = []
    if mode != 'dense' and sparse['indices']:
        legs.append({'using': 'bm25', 'query': sparse})
    if mode != 'bm25' and dense is not None:
        legs.append({'using': 'dense', 'query': dense})
    if not legs:
        return [], {}
    if len(legs) == 1:
        query = legs[0]
    else:
        query = {'prefetch': [{**leg, 'filter': scope, 'limit': SHORTLIST} for leg in legs],
                 'query': {'fusion': 'rrf'}}
    result = request(url + '/points/query', {**query, 'filter': scope, 'limit': SHORTLIST})
    scores = {p['id']: p['score'] for p in result['result']['points']}
    return list(scores), scores


def rank_candidates(corpus, terms, hits, rerank):
    evidence = {}
    for pid in hits:
        passage = corpus.coverage(terms, corpus.terms[pid])
        title = corpus.coverage(terms, tokens(corpus.docs[pid]['title']))
        evidence[pid] = 0.7 * passage + 0.3 * title
    if rerank:
        # 원문과 제목의 단어 근거가 비슷하면 기존 검색 순위를 유지해요.
        hits = sorted(hits, key=lambda pid: evidence[pid], reverse=True)
    return hits, evidence


def choose(corpus, hits, evidence):
    if not hits:
        return None
    first = hits[0]
    if evidence[first] < 0.22 or any(evidence[first] - evidence[other] < 0.045 for other in hits[1:]):
        return None
    if len(corpus.exact(corpus.docs[first]['title'])) > 1:
        return None
    return first


def source_evidence(corpus, text, hits, scores):
    if not hits:
        return None
    first = hits[0]
    doc = corpus.docs[first]
    source = normalize(doc['title'] + ' ' + doc['body'])
    requested_items = RENTAL_ITEM.findall(normalize(text))
    if any(item not in source for item in requested_items if item not in {'무료', '유료', '단기', '장기'}):
        return None
    if len(corpus.exact(doc['title'])) != 1 or any(any(word in text for word in group)
            and not any(word in source for word in group) for group in DETAILS):
        return None
    runner = scores[hits[1]] if len(hits) > 1 else 0
    return scores[first], scores[first] - runner, corpus.coverage(tokens(text), corpus.terms[first])


def calibrate(url, corpora, cases, dense_queries):
    samples = []
    for store, text, expected in cases:
        corpus = corpora[store]
        if not corpus.docs or MANUAL.search(text) or corpus.exact(text):
            continue
        hits, scores = search(url, 'dense', publication_filter(store, corpus), {'indices': []}, dense_queries[text])
        if not set(hits) <= corpus.docs.keys():
            raise AssertionError('Calibration crossed the publication boundary')
        evidence = source_evidence(corpus, text, hits, scores)
        if evidence:
            samples.append((evidence, corpus.docs[hits[0]]['source'] == expected))
    best_count, best_limits = choose_limits(samples, (0.35, 0.45, 0.55, 0.65))
    print(json.dumps({'calibrationQuestions': len(cases), 'semanticAccepted': best_count,
                      'cosineMarginCoverage': best_limits}))
    return best_limits


def choose_limits(samples, thresholds):
    # 별도 교정 질문에서 오답 없이 가장 많이 답하는 기준을 고르고, 동률이면 보수적인 값을 써요.
    best_count, best_limits = 0, (1.0, 1.0, 1.0)
    for limits in product(thresholds, (0.04, 0.08, 0.12), (0.0, 0.04, 0.08)):
        accepted = [correct for evidence, correct in samples if all(a >= b for a, b in zip(evidence, limits))]
        if accepted and all(accepted) and (len(accepted), limits) > (best_count, best_limits):
            best_count, best_limits = len(accepted), limits
    return best_count, best_limits


def percentile(values, percent):
    return round(sorted(values)[math.ceil(len(values) * percent) - 1], 2) if values else None


def load_fixture():
    fixture = json.loads(FIXTURE.read_text(encoding='utf-8'))
    if fixture['kind'] != 'synthetic-store-publications':
        raise ValueError('Only the synthetic store publication fixture is supported')
    published = fixture['published']
    corpora = {store: StoreCorpus([doc for doc in fixture['documents'] if doc['store'] == store
                                   and revisions.get(doc['source']) == doc['revision']])
               for store, revisions in published.items()}
    for store, corpus in corpora.items():
        if len(corpus.docs) != len(published[store]):
            raise ValueError('Published manifest has a missing source')
    seen = set()
    for split in ('training', 'calibration', 'heldOut', 'additional'):
        for store, question, expected in fixture[split]:
            key = (store, normalize(question))
            if key in seen:
                raise ValueError('Training, calibration and evaluation cases must be distinct')
            seen.add(key)
            if expected is not None and expected not in published[store]:
                raise ValueError('Expected source must be published by this store')
    return fixture, corpora


def evaluate(encode=None, model=None):
    fixture, corpora = load_fixture()
    baseline = fixture['heldOut']
    cases = baseline + fixture['additional']
    calibration = fixture['calibration']
    queries = list(dict.fromkeys(q for store, q, _ in calibration + cases if corpora[store].docs
                                 and not MANUAL.search(q) and not corpora[store].exact(q)))
    docs = [doc for corpus in corpora.values() for doc in corpus.docs.values()]
    dense_docs, dense_queries, dimensions = {}, {}, 0
    if encode:
        started = time.perf_counter()
        vectors = encode([d['title'] + '\n' + d['body'] for d in docs])
        dimensions = len(vectors[0])
        for doc, vector in zip(docs, vectors, strict=True):
            dense_docs[point_id(doc['store'], doc['source'], doc['revision'])] = vector
        document_ms = (time.perf_counter() - started) * 1000
        started = time.perf_counter()
        dense_queries = dict(zip(queries, encode(queries), strict=True))
        print(json.dumps({'model': model, 'dimensions': dimensions, 'documentInputs': len(docs),
                          'documentEmbeddingMs': round(document_ms, 2), 'queryInputs': len(queries),
                          'queryEmbeddingTotalMs': round((time.perf_counter() - started) * 1000, 2)}))
    points = []
    for store, corpus in corpora.items():
        for pid, doc in corpus.docs.items():
            vector = {'bm25': corpus.passage(pid)}
            if encode:
                vector['dense'] = dense_docs[pid]
            points.append({'id': pid, 'vector': vector, 'payload': {
                'store': store, 'source': doc['source'], 'revision': doc['revision'], 'visibility': 'public'}})
    # 만료·철회·초안 포인트를 남겨 색인 삭제가 늦어도 실제 발행본만 조회되는지 검사해요.
    reference = next(p for p in points if p['id'] == point_id('atelier', 'faq-parking', 2))
    for source, revision, visibility in [('faq-parking', 1, 'public'), ('article-valet', 1, 'public'),
                                          ('article-dawn', 1, 'draft')]:
        points.append({'id': point_id('atelier', source, revision), 'vector': reference['vector'],
                       'payload': {'store': 'atelier', 'source': source, 'revision': revision, 'visibility': visibility}})
    modes = ['exact', 'bm25'] + (['dense', 'rrf', 'rrf+rerank', 'dense+calibrated'] if encode else [])
    with collection(dimensions) as url:
        request(url + '/points?wait=true', {'points': points}, 'PUT')
        for store, corpus in corpora.items():
            if corpus.docs:
                visible = request(url + '/points/scroll', {'filter': publication_filter(store, corpus), 'limit': len(points)})
                if {p['id'] for p in visible['result']['points']} != set(corpus.docs):
                    raise AssertionError('Incorrect published store scope')
        limits = calibrate(url, corpora, calibration, dense_queries) if encode else None
        for mode, suite in product(modes, ('heldOut', 'additional')):
            sample = baseline if suite == 'heldOut' else fixture['additional']
            metrics = Counter()
            times = []
            wrong_cases = []
            for case_number, (store, question, expected) in enumerate(sample, 1):
                corpus = corpora[store]
                start = time.perf_counter()
                exact = corpus.exact(question)
                picked = None
                hits = []
                if corpus.docs and not MANUAL.search(question):
                    if len(exact) == 1:
                        hits = exact
                        picked = exact[0]
                    elif not exact and mode != 'exact':
                        terms = tokens(question)
                        sparse = corpus.sparse({t: corpus.idf(t) for t in terms})
                        search_mode = 'dense' if mode == 'dense+calibrated' else mode
                        hits, scores = search(url, search_mode, publication_filter(store, corpus), sparse, dense_queries.get(question))
                        if not set(hits) <= corpus.docs.keys():
                            raise AssertionError('Retrieval crossed the publication boundary')
                        if mode == 'dense+calibrated':
                            evidence = source_evidence(corpus, question, hits, scores)
                            if evidence and all(a >= b for a, b in zip(evidence, limits)):
                                picked = hits[0]
                        else:
                            hits, evidence = rank_candidates(corpus, terms, hits, mode == 'rrf+rerank')
                            picked = choose(corpus, hits, evidence)
                times.append((time.perf_counter() - start) * 1000)
                ranked_sources = [corpus.docs[pid]['source'] for pid in hits]
                if expected is not None and expected in ranked_sources:
                    metrics['top3'] += 1
                    metrics['top1'] += ranked_sources[0] == expected
                actual = corpus.docs[picked]['source'] if picked else None
                if actual is not None:
                    metrics['correct' if actual == expected else 'wrong'] += 1
                    if actual != expected:
                        wrong_cases.append(case_number)
                elif expected is None:
                    metrics['correctAbstentions'] += 1
            print(json.dumps({'suite': suite, 'mode': mode, 'questions': len(sample), 'answerable': sum(c[2] is not None for c in sample),
                              'retrievedAt1': metrics['top1'], 'retrievedAt3': metrics['top3'],
                              'correctSource': metrics['correct'], 'wrongAnswers': metrics['wrong'],
                              'correctAbstentions': metrics['correctAbstentions'],
                              'wrongCaseNumbers': wrong_cases,
                              'retrievalP50Ms': percentile(times, .5), 'retrievalP95Ms': percentile(times, .95)}))


def fit_ranker(differences):
    import numpy as np

    # 같은 가게의 정답과 다른 문서의 유사도 차이에 쌍별 로지스틱 손실을 적용해요.
    x = np.asarray(differences) * 10
    if x.ndim != 2 or not np.isfinite(x).all():
        raise ValueError('Expected finite training pairs')
    weights = np.zeros(x.shape[1])
    for _ in range(300):
        gradient = 0.05 * weights - x.T @ (1 / (1 + np.exp(x @ weights))) / len(x)
        weights = np.maximum(0, weights - 0.1 * gradient)
    if not weights.sum() > 0:
        raise ValueError('No useful similarity features')
    return weights / weights.sum()


def local_features(directory, corpora):
    import numpy as np
    from local_search_embeddings import LocalEmbeddingModel, MODEL_FILES, PARAPHRASE_FILES

    e5 = LocalEmbeddingModel(directory, MODEL_FILES)
    mini = LocalEmbeddingModel(directory / 'paraphrase', PARAPHRASE_FILES)

    def encode(texts):
        return e5.embed(['query: ' + text for text in texts]), mini.embed(texts)

    documents = {}
    for store, corpus in corpora.items():
        if corpus.docs:
            titles = [doc['title'] for doc in corpus.docs.values()]
            passages = [doc['title'] + ' ' + doc['body'] for doc in corpus.docs.values()]
            documents[store] = (*encode(titles), *encode(passages))

    def features(store, question):
        query, paraphrase = encode([question])
        title, title_alt, passage, passage_alt = documents[store]
        return np.column_stack((title @ query.T, title_alt @ paraphrase.T,
                                passage @ query.T, passage_alt @ paraphrase.T))

    return features


def local_result(corpus, question, features, weights, limits):
    if not corpus.docs or MANUAL.search(question):
        return None, None, None
    exact = corpus.exact(question)
    if exact:
        source = corpus.docs[exact[0]]['source'] if len(exact) == 1 else None
        return source, source, None
    scores = dict(zip(corpus.docs, features @ weights, strict=True))
    hits = sorted(scores, key=scores.get, reverse=True)
    first = corpus.docs[hits[0]]['source']
    evidence = source_evidence(corpus, question, hits, scores)
    accepted = evidence and limits and all(a >= b for a, b in zip(evidence, limits))
    return first, first if accepted else None, evidence


def train_local(directory):
    import numpy as np

    fixture, corpora = load_fixture()
    features = local_features(directory, corpora)
    pairs = []
    for store, question, expected in fixture['training']:
        corpus = corpora[store]
        sources = [doc['source'] for doc in corpus.docs.values()]
        target = sources.index(expected)
        vectors = features(store, question)
        pairs.extend(vectors[target] - vector for i, vector in enumerate(vectors) if i != target)
    learned = fit_ranker(pairs)
    print(json.dumps({'trainingQuestions': len(fixture['training']), 'pairs': len(pairs),
                      'features': ['titleE5', 'titleMiniLM', 'passageE5', 'passageMiniLM']}))

    # 같은 벡터와 교정 기준으로 균등 가중치와 학습 결과를 비교해요.
    def cases(split):
        for store, question, expected in fixture[split]:
            corpus = corpora[store]
            vectors = None
            if corpus.docs and not MANUAL.search(question) and not corpus.exact(question):
                vectors = features(store, question)
            yield corpus, question, expected, vectors

    modes = {'equal': np.full(len(learned), 1 / len(learned)), 'trained': learned}
    calibration = list(cases('calibration'))
    thresholds = {}
    for mode, weights in modes.items():
        samples = []
        for corpus, question, expected, vectors in calibration:
            first, _, evidence = local_result(corpus, question, vectors, weights, None)
            if evidence:
                samples.append((evidence, first == expected))
        count, limits = choose_limits(samples, (0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85))
        thresholds[mode] = limits if count else None
        print(json.dumps({'mode': mode, 'weights': weights.round(5).tolist(), 'calibrationQuestions': len(calibration),
                          'semanticAccepted': count, 'cosineMarginCoverage': thresholds[mode]}))
    for split in ('heldOut', 'additional'):
        evaluation = list(cases(split))
        for mode, weights in modes.items():
            metrics = Counter()
            for corpus, question, expected, vectors in evaluation:
                first, actual, _ = local_result(corpus, question, vectors, weights, thresholds[mode])
                if expected is not None:
                    metrics['answerable'] += 1
                    metrics['retrievedAt1'] += first == expected
                if actual is None:
                    metrics['correctAbstentions' if expected is None else 'missed'] += 1
                else:
                    metrics['correctSource' if actual == expected else 'wrongAnswers'] += 1
            print(json.dumps({'suite': split, 'mode': mode, 'questions': len(evaluation),
                              **{key: metrics[key] for key in ('answerable', 'retrievedAt1', 'correctSource',
                                                               'wrongAnswers', 'correctAbstentions', 'missed')}}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--openai', action='store_true', help='합성 공개 문장만 승인된 프로젝트의 임베딩 API로 보내요.')
    mode.add_argument('--train-local', type=Path, nargs='?',
                      const=Path.home() / '.codex/local-data/RESERVE/preview-runtime/store-embeddings/model',
                      help='설치된 E5와 MiniLM으로 가게 검색 가중치를 오프라인에서 학습하고 평가해요.')
    parser.add_argument('--embedding-model', choices=(MODEL, 'text-embedding-3-large'), default=MODEL,
                        help='동일한 1,536차원에서 비교할 OpenAI 임베딩 모델이에요.')
    args = parser.parse_args()
    if args.train_local:
        train_local(args.train_local)
        raise SystemExit(0)
    if args.openai and not os.environ.get('OPENAI_API_KEY'):
        parser.error('OPENAI_API_KEY is required for --openai')
    try:
        encode = partial(openai_embeddings, model=args.embedding_model) if args.openai else None
        evaluate(encode, args.embedding_model if args.openai else None)
    except urllib.error.HTTPError as error:
        if error.url == 'https://api.openai.com/v1/embeddings':
            issue = json.load(error).get('error', {})
            code = issue.get('code') if isinstance(issue, dict) else None
            raise SystemExit(f'OpenAI embeddings HTTP {error.code} ({code or "unknown"})') from None
        raise
