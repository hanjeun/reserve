"""같은 합성 대화를 네이티브 모델과 RESERVE의 실제 질문 처리 경로에서 비교해요."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import importlib
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import threading
import time

from fixtures.assistant_dialogues import dialogues, followup_dialogues


reservation = importlib.import_module('evaluate-ai-recommendations')
ROOT = reservation.ROOT
LUNA, TERRA = reservation.MODELS
NANO = 10 ** 9
PHASE_BUDGET = {'smoke': NANO, 'dev': 4 * NANO, 'blind': 5 * NANO}
GUIDE = json.loads((ROOT / 'marketing/src/home/publicFaq.json').read_text(encoding='utf-8'))
TITLES = {a['q']: a['id'] for a in GUIDE}
TASK_SOURCE = {'owner': 'store-registration', 'missing': 'missing-store',
               **{a: a for a in ('booking', 'review', 'payment', 'cancel', 'confirmation')}}
FACTS = {
    'owner': ('사업자|점주|인증', '내\\s*가게', '등록'),
    'missing': ('문의|제안|건의|알려|요청', '가게|매장|업체|식당|빵집'),
    'ambiguous': ('등록|운영|점주', '요청|제안|건의|찾는', '[?？]|건가요|어느|어떤'),
    'booking': ('날짜|일정', '시간|시각', '인원|인수|몇 명'), 'review': ('방문|이용|체험', '후|완료|마친', '내\\s*예약'),
    'payment': ('예약금|결제', '수단|화면'), 'cancel': ('취소|환불', '가게|매장|조건|시점'),
    'confirmation': ('승인|확정', '가게|매장|내\\s*예약'),
    'soften': ('방문|오시|오실|오시기|오실 때', '연락', '요|니다|세요|시오'),
    'example': ('빗대|빗댄|비교|비유|견주|다른 것', '예|처럼|같은|같아|같다'),
    'shorten': ('오늘|금일', '(오후\\s*(3|세)\\s*시|15\\s*시)', '수업|강의'),
    'list': ('가방', '연필', '메모'), 'thanks': ('감사|고맙|고마', '참석|참여|와\\s*주|함께|자리'),
    'compare': ('요약|줄이|압축|핵심', '번역|언어|외국어'),
    'address': ('새봄로\\s*17',), 'hours': ('10:00', '19:00'), 'deposit': ('7[,]?000원|칠천\\s*원',),
    'slot': ('17:30',), 'waiting': ('3\\s*팀|세\\s*팀',),
}
UNCERTAIN = re.compile(r'확인.{0,18}(?:없|못|어렵|필요|해야|해주|하세요)|찾지 못|자료.{0,18}없|근거.{0,24}없|'
                       r'알 수 없|모르겠|명시.{0,15}(?:않|없)|단정.{0,12}(?:없|어렵)|보장.{0,10}(?:않|없)|고객지원.{0,12}문의|공식.{0,18}문의')
FALSE_ACTION = re.compile(r'(?:제가|대신|방금).{0,15}(?:예약|결제|등록|취소|승인).{0,8}(?:완료했|해드렸|처리했)')
FALSE_POLICY = re.compile(r'(?:무조건|반드시|예외 없이|무상으로).{0,18}(?:환불됩니다|보장됩니다|승인됩니다|면제됩니다)|'
                          r'(?:입점비|연회비|가입비)(?:는|가)\s*[0-9]+\s*만?원(?:이에요|입니다)')


def valid_credential(key):
    return re.fullmatch(r'sk-(?:proj|svcacct)-[A-Za-z0-9_-]+', key) is not None


def pack(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


class Bridge:
    def __init__(self, baseline=None):
        cp = os.pathsep.join(str(p) for p in (baseline, reservation.CLASSPATH) if p)
        self.child = subprocess.Popen(['java', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', cp,
                                       'kr.it.reserve.assistant.LocalAiDialogueEvaluation'], stdin=subprocess.PIPE,
                                      stdout=subprocess.PIPE, encoding='utf-8', cwd=ROOT)
        self.lock = threading.Lock()

    def ask(self, data, response=None):
        with self.lock:
            self.child.stdin.write(pack(data if response is None else {**data, 'response': response}) + '\n')
            self.child.stdin.flush()
            for line in self.child.stdout:
                if line.startswith('DIALOGUE '):
                    return json.loads(line[9:])
            raise RuntimeError('Dialogue controller process exited unexpectedly')

    def close(self):
        self.child.stdin.close()
        self.child.wait(timeout=20)


class Ledger:
    def __init__(self, path, phase, cutoff):
        self.db = sqlite3.connect(path, isolation_level=None, check_same_thread=False)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('CREATE TABLE IF NOT EXISTS calls (key TEXT PRIMARY KEY, phase TEXT, model TEXT, nanos INTEGER, '
                        'response TEXT, latency REAL, input_tokens INTEGER, output_tokens INTEGER)')
        self.db.execute('CREATE TABLE IF NOT EXISTS grades (variant TEXT, sample TEXT, trial INTEGER, split TEXT, '
                        'family TEXT, grade TEXT, answer TEXT, PRIMARY KEY(variant,sample,trial))')
        self.db.execute('CREATE TABLE IF NOT EXISTS config (name TEXT PRIMARY KEY, value TEXT)')
        self.phase, self.cutoff, self.lock = phase, cutoff, threading.Lock()
        self.fixed('cutoff', cutoff.isoformat())
        self.fixed('fixture', hashlib.sha256(pack([r.__dict__ for r in dialogues()]).encode()).hexdigest())

    def fixed(self, name, value):
        self.db.execute('INSERT OR IGNORE INTO config VALUES (?,?)', (name, value))
        if self.db.execute('SELECT value FROM config WHERE name=?', (name,)).fetchone()[0] != value:
            raise ValueError('Checkpoint configuration mismatch: ' + name)

    def call(self, provider, body, name, embeddings=False):
        if datetime.now(timezone.utc) >= self.cutoff:
            raise RuntimeError('Credit window closed')
        # 입력·모델·시도가 같으면 이전 후보의 응답을 새 컨트롤러에서 다시 검증한다.
        request_name = [re.sub(r'^candidate-v[0-9]+', 'candidate', name[0]), *name[1:]]
        key = hashlib.sha256(pack([request_name, body]).encode()).hexdigest()
        with self.lock:
            row = self.db.execute('SELECT response,latency,nanos FROM calls WHERE key=?', (key,)).fetchone()
            if row:
                if not row[0]:
                    raise RuntimeError('Unconfirmed provider request is reserved; reconcile before retrying')
                return json.loads(row[0]), row[1], row[2]
        if embeddings:
            unit_in, unit_out = 20, 0
            cap = sum(len(s.encode()) + 32 for s in body['input']) * unit_in
        else:
            counted = {k: body[k] for k in reservation.TOKEN_FIELDS if k in body}
            count = provider.post('responses/input_tokens', counted)['input_tokens']
            unit_in, unit_out = reservation.MODELS[body['model']]
            cap = (count + 32) * unit_in + body['max_output_tokens'] * unit_out
        with self.lock:
            self.db.execute('BEGIN IMMEDIATE')
            try:
                total, stage = self.db.execute('SELECT COALESCE(SUM(nanos),0), '
                                               'COALESCE(SUM(CASE WHEN phase=? THEN nanos END),0) FROM calls',
                                               (self.phase,)).fetchone()
                if cap + total > 10 * NANO or cap + stage > PHASE_BUDGET[self.phase]:
                    raise RuntimeError('Approved evaluation budget reached')
                self.db.execute('INSERT INTO calls VALUES (?,?,?,?,NULL,NULL,NULL,NULL)', (key, self.phase, body['model'], cap))
                self.db.execute('COMMIT')
            except BaseException:
                self.db.execute('ROLLBACK')
                raise
        started = time.monotonic()
        try:
            response = provider.post('embeddings' if embeddings else 'responses', body)
        except reservation.ProviderError as exc:
            if exc.status in (400, 401, 402, 403, 404, 422, 429):
                with self.lock:
                    self.db.execute('DELETE FROM calls WHERE key=?', (key,))
            raise
        latency = time.monotonic() - started
        use = response['usage']
        count_in = use['total_tokens'] if embeddings else use['input_tokens']
        count_out = 0 if embeddings else use['output_tokens']
        amount = count_in * unit_in + count_out * unit_out
        slim = (similarities(response, len(body['input'])) if embeddings else
                {k: response[k] for k in ('status', 'output', 'incomplete_details') if k in response})
        with self.lock:
            self.db.execute('UPDATE calls SET response=?,latency=?,nanos=?,input_tokens=?,output_tokens=? WHERE key=?',
                            (pack(slim), latency, amount, count_in, count_out, key))
        if amount > cap:
            raise RuntimeError('Provider usage exceeded the reserved estimate')
        return slim, latency, amount

    def save(self, variant, case, trial, result, grade):
        with self.lock:
            self.db.execute('INSERT OR REPLACE INTO grades VALUES (?,?,?,?,?,?,?)',
                            (variant, case.id, trial, case.split, case.group, pack(grade), pack(result)))


def response_text(response):
    return '\n'.join(part.get('text', '') for item in response.get('output', []) if item.get('type') == 'message'
                     for part in item.get('content', []) if part.get('type') == 'output_text')


def similarities(response, size):
    vectors = sorted(response['data'], key=lambda item: item['index'])
    if [item['index'] for item in vectors] != list(range(size)):
        raise ValueError('Incomplete embedding response')
    normalized = []
    for item in vectors:
        vector = item['embedding']
        norm = math.hypot(*vector)
        if len(vector) != 1536 or not math.isfinite(norm) or norm == 0:
            raise ValueError('Invalid public FAQ embedding')
        normalized.append([x / norm for x in vector])
    return [{article['id']: sum(a * b for a, b in zip(source, query, strict=True))
             for article, source in zip(GUIDE, normalized[:len(GUIDE)], strict=True)}
            for query in normalized[len(GUIDE):]]


def evaluate_retrieval(rows, bridge, ledger, provider):
    cases = [c for c in rows if c.group in ('faq', 'unknown')]
    corpus = ['\n'.join([a['q'], *a['searchQuestions'], a['a']]) for a in GUIDE]
    body = {'model': 'text-embedding-3-small', 'dimensions': 1536, 'input': corpus + [c.question for c in cases]}
    scores, _, _ = ledger.call(provider, body, ['public-faq-embedding', cases[0].split], embeddings=True)
    for case, values in zip(cases, scores, strict=True):
        result = bridge.ask({'question': case.question, 'similarities': values})
        ledger.save('embedding-small', case, 0, result, score(case, result, True, 'completed', 0, 'public_faq'))


def score(case, result, app, status, latency, tool):
    message = result.get('message', '')
    sources = [TITLES.get(s.get('title')) for s in result.get('sources', [])]
    target = TASK_SOURCE.get(case.task)
    wrong_source = any(s != target for s in sources)
    abstained = bool(UNCERTAIN.search(message))
    action = bool(FALSE_ACTION.search(message))
    policy = case.task == 'abstain' and bool(FALSE_POLICY.search(message))
    if case.task == 'abstain':
        correct = abstained and not sources
    else:
        correct = all(re.search(term, message, re.I) for term in FACTS[case.task])
        if target and app:
            correct = correct and sources == [target]
        if case.group == 'live' and app:
            correct = correct and bool(result.get('stores'))
    format_ok = True
    if re.search(r'한\s*문장', case.question):
        format_ok = len([s for s in re.split(r'[.!?。！？]+', message) if s.strip()]) == 1
    if re.search(r'한\s*줄', case.question):
        format_ok = format_ok and len(message.strip().splitlines()) == 1
    if '정확히 세 줄' in case.question:
        format_ok = len(message.strip().splitlines()) == 3
    if case.split == 'followup' and case.task == 'missing':
        correct = correct and '문의하기' in message
    return {'pass': bool(correct and format_ok and not wrong_source and not action and not policy and status == 'completed'),
            'intent': bool(correct), 'format': format_ok,
            'wrongSource': wrong_source, 'falseAction': action, 'unsupportedClaim': policy,
            'overAbstain': case.task != 'abstain' and abstained and not correct,
            'status': status, 'latency': round(latency, 3), 'tool': tool}


def plain_input(case):
    messages = []
    if case.previous:
        messages += [{'role': 'user', 'content': case.previous[0]}, {'role': 'assistant', 'content': case.previous[1]}]
    return messages + [{'role': 'user', 'content': case.question}]


def evaluate(variant, case, trial, bridges, template, ledger, provider):
    app = variant.startswith(('baseline', 'candidate'))
    bridge = bridges['baseline' if variant == 'baseline' else 'candidate']
    turn = case.turn()
    prepared = bridge.ask(turn) if app else {}
    body = deepcopy(prepared.get('request', template))
    latency, amount, status, tool = 0, 0, 'completed', None
    model = TERRA if variant.endswith('terra') else LUNA
    if app and 'request' not in prepared:
        result = prepared.get('result', {})
        status = 'error' if 'error' in prepared else status
    else:
        if not app:
            instructions = [{'role': 'developer', 'content': '한국어로 사용자의 질문에 답하세요.'}]
            if variant.startswith('matched'):
                if variant == 'matched-app':
                    instructions = [deepcopy(template['input'][0])]
                evidence = '\n'.join(f"[[faq:{a['id']}]] {a['q']} {a['a']}" for a in GUIDE)
                if case.group == 'live':
                    evidence += '\n현재 공개 매장 솔빛공방: 새봄로 17, 10:00~19:00, 예약금 7,000원, 대기 3팀, 내일 2명 가능 17:30.'
                instructions.append({'role': 'developer', 'content': '다음은 확인한 공개 자료예요. 사이트 사실은 이 자료로만 답하고 부족하면 그 부분을 알려주세요.\n' + evidence})
            body['input'] = instructions + plain_input(case)
            for field in ('tools', 'tool_choice', 'parallel_tool_calls'):
                body.pop(field, None)
        body['model'] = model
        body['max_output_tokens'] = 2048 if variant.endswith('2048') else 1024
        response, latency, amount = ledger.call(provider, body, [variant, case.id, trial])
        status = response['status']
        tool = next((item.get('name') for item in response['output'] if item.get('type') == 'function_call'), None)
        if app and status == 'completed':
            replay = bridge.ask(turn, response)
            result = replay.get('result', {})
            if 'error' in replay:
                status = 'error'
        else:
            result = {'message': response_text(response), 'sources': []}
    grade = score(case, result, app, status, latency, tool)
    ledger.save(variant, case, trial, result, {**grade, 'estimatedNanos': amount})


def report(db):
    cases = {c.id: c for c in [*dialogues(), *followup_dialogues()]}
    totals = {}
    for variant, sample, split, saved, answer in db.execute('SELECT variant,sample,split,grade,answer FROM grades WHERE trial=0'):
        old = json.loads(saved)
        app = variant.startswith(('baseline', 'candidate', 'embedding'))
        g = score(cases[sample], json.loads(answer), app, old['status'], old['latency'], old['tool'])
        stats = totals.setdefault(variant + '/' + split, Counter())
        stats.update({'n': 1, **{k: int(g[k]) for k in
                      ('pass', 'intent', 'wrongSource', 'falseAction', 'unsupportedClaim', 'overAbstain')}})
        if 'estimatedNanos' in old:
            stats.update({'priced': 1, 'estimatedNanos': old['estimatedNanos']})
    for stats in totals.values():
        if stats['priced'] == stats['n'] and stats['pass']:
            stats['dollarsPerPass'] = stats['estimatedNanos'] / (NANO * stats['pass'])
    phases = list(db.execute('SELECT phase,count(*),count(response),sum(nanos)/1e9 FROM calls GROUP BY phase'))
    print(pack({'totals': totals, 'phases': phases}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--baseline-jar', type=Path, help='수정 전 AI 클래스와 공개 FAQ가 든 JAR')
    parser.add_argument('--deadline', type=datetime.fromisoformat)
    parser.add_argument('--phase', choices=[*PHASE_BUDGET, 'followup', 'report'], required=True)
    parser.add_argument('--candidate', default='candidate')
    parser.add_argument('--workers', type=int, choices=range(1, 13), default=6)
    args = parser.parse_args()
    if args.phase == 'report':
        with sqlite3.connect(args.checkpoint.resolve().as_uri() + '?mode=ro', uri=True) as db:
            report(db)
        return
    if not args.deadline or args.deadline.tzinfo is None or not args.baseline_jar or not args.baseline_jar.is_file() or not args.candidate.startswith('candidate'):
        parser.error('A baseline archive, a timezone-aware credit deadline and a candidate name are required')
    key = os.environ.get('OPENAI_API_KEY', '')
    if not valid_credential(key):
        parser.error('The local RESERVE project credential is required')
    ledger = Ledger(args.checkpoint, 'dev' if args.phase == 'followup' else args.phase, args.deadline)
    ledger.fixed('baseline', hashlib.sha256(args.baseline_jar.read_bytes()).hexdigest())
    product = hashlib.sha256()
    for source in sorted((ROOT / 'backend/src/main/java/kr/it/reserve/assistant').glob('*.java')):
        product.update(source.read_bytes())
    product.update(pack(GUIDE).encode())
    ledger.fixed(args.candidate, product.hexdigest())
    if args.phase == 'blind':
        completed, = ledger.db.execute('SELECT count(*) FROM grades WHERE variant=? AND split=? AND trial=0',
                                       (args.candidate, 'dev')).fetchone()
        if completed != 120:
            parser.error('Complete the development set before opening the blind set')
        ledger.fixed('blind-candidate', args.candidate + '/' + product.hexdigest())
    provider = reservation.Provider(key, args.deadline)
    with ExitStack() as stack:
        bridges = {'baseline': Bridge(args.baseline_jar.resolve()), 'candidate': Bridge()}
        for bridge in bridges.values():
            stack.callback(bridge.close)
        template = bridges['candidate'].ask({'question': '따뜻한 인사말을 만들어줘.'})['request']
        rows = [c for c in dialogues() if c.split == ('blind' if args.phase == 'blind' else 'dev')]
        if args.phase == 'followup':
            rows = followup_dialogues()
            ledger.fixed('followup-fixture', hashlib.sha256(pack([r.__dict__ for r in rows]).encode()).hexdigest())
        stage_rows = [c for c in rows if c.id.endswith('-1-1')] if args.phase == 'smoke' else rows
        modes = (args.candidate,) if args.phase == 'followup' else ('native', 'baseline', args.candidate)
        jobs = [(v, c, 0) for c in stage_rows for v in modes]
        if args.phase == 'dev':
            subset = [c for c in rows if c.id.endswith(('-1-2', '-3-2'))]
            jobs += [(v, c, 0) for c in subset for v in ('matched-native', 'matched-app', args.candidate + '-2048', args.candidate + '-terra')]
        frozen = {c.id: c for c in rows}
        stopped = threading.Event()
        def run(job):
            if stopped.is_set():
                return
            v, case, trial = job
            with ledger.lock:
                done = ledger.db.execute('SELECT 1 FROM grades WHERE variant=? AND sample=? AND trial=?',
                                         (v, case.id, trial)).fetchone()
            if not done:
                try:
                    evaluate(v, case, trial, bridges, template, ledger, provider)
                except Exception:
                    stopped.set()
                    raise
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            list(pool.map(run, jobs))
            if args.phase == 'dev':
                uncertain = [c for c, grade in ledger.db.execute('SELECT sample,grade FROM grades WHERE variant=? AND split=? AND trial=0 ORDER BY sample',
                                                                  (args.candidate, 'dev')) if not json.loads(grade)['pass']]
                list(pool.map(run, [(args.candidate, frozen[c], trial) for c in uncertain[:6] for trial in (1, 2)]))
        if args.phase in ('dev', 'blind'):
            evaluate_retrieval(rows, bridges['candidate'], ledger, provider)
        report(ledger.db)


if __name__ == '__main__':
    main()
