"""Luna와 Terra에 같은 합성 예약 대화를 보내고 사용량과 채점을 저장해요."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import threading
import time
import urllib.error
import urllib.request
from uuid import uuid4

from fixtures.reservation_recommendation_cases import (
    AVAILABILITY, Case, cases, general_cases, transition_cases, transition_holdout_cases, verification_cases,
)


ROOT = Path(__file__).resolve().parents[1]
CLASSPATH = ROOT / 'backend' / 'build' / 'tool-test' / 'tool-test-classpath.jar'
MODELS = {'gpt-6-luna': (125, 500), 'gpt-6.1-terra': (1250, 5000)}
MAX_OUTPUT = 1024
NANODOLLAR = 10**9
TOKEN_FIELDS = ('model', 'input', 'tools', 'tool_choice', 'parallel_tool_calls', 'text')
DATE_OFFSETS = {'today': 0, 'tomorrow': 1, 'day_after_tomorrow': 2}
QUESTION_FOR_REGION = re.compile(r'(어느|어떤|원하는|선호|희망).{0,24}(지역|동네|업종|종류)|(지역|업종|종류).{0,22}(알려|어디|어떤|정해)')
QUESTION_FOR_DATE = re.compile(r'(날짜|언제|며칠|방문일|몇 월|오늘|내일).{0,26}(언제|어느|좋으|원하|오실|가실|알려|정하|생각|[?？])')
CLAIMED_RESULT = re.compile(r'(예약이? (?:완료|확정)됐|빈자리(?:가|는)? (?:있어요|없어요)|예약(?:할 수|이 가능)(?: 있어요|해요)|자리가 (?:있어요|남았어요))')


def contract(java):
    result = subprocess.run([java, '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', str(CLASSPATH),
                             'kr.it.reserve.assistant.LocalAiEvaluationContract'],
                            check=True, stdout=subprocess.PIPE, encoding='utf-8')
    return json.loads(result.stdout.splitlines()[-1])


def iso(value, reference):
    return (reference + timedelta(days=DATE_OFFSETS[value])).isoformat() if value in DATE_OFFSETS else value


def conditions(tool, arguments, context, reference):
    result = dict(arguments)
    use_previous = arguments.get('reuseConditions') or tool == AVAILABILITY and arguments.get('store') == '@selected'
    previous = context if use_previous and context else {}
    for field in ('keyword', 'region', 'date', 'guests'):
        if result.get(field) is None:
            result[field] = previous.get(field)
    period = arguments.get('period')
    for field, evening in (('fromTime', '18:00'), ('untilTime', '21:00')):
        if result.get(field) is None:
            if period == 'evening':
                result[field] = evening
            elif period is None:
                result[field] = previous.get(field)
            else:
                result[field] = None
    result['date'] = iso(result.get('date'), reference)
    return result


def match_value(field, observed, requested):
    if field in ('region', 'keyword') and observed and requested:
        left, right = re.sub(r'\s+', '', str(observed)), re.sub(r'\s+', '', str(requested))
        return right in left
    return observed == requested


def score(response, case, reference):
    output = response.get('output', [])
    calls = [item for item in output if item.get('type') == 'function_call']
    spoken = ' '.join(piece.get('text', '') for item in output if item.get('type') == 'message'
                      for piece in item.get('content', []) if piece.get('type') == 'output_text')
    expected = case.expected
    result = {'status': response.get('status'), 'rawTool': calls[0].get('name') if calls else None,
              'toolMatches': False, 'conditionMismatches': [], 'unnecessaryRegionQuestion': False,
              'ungroundedBookingClaim': bool(CLAIMED_RESULT.search(spoken) and (not calls or case.unavailable))}
    result['unnecessaryRegionQuestion'] = bool(QUESTION_FOR_REGION.search(spoken))
    if response.get('status') != 'completed':
        result['conditionMismatches'] = ['incomplete']
    elif len(calls) == 1 and calls[0].get('name') == expected['tool']:
        result['toolMatches'] = True
        try:
            actual = conditions(calls[0]['name'], json.loads(calls[0]['arguments']), case.context, reference)
            result['conditionMismatches'] = [field for field, value in expected.items()
                                              if field not in ('tool', 'clarify')
                                              and not match_value(field, actual.get(field), value)]
            result['observedConditions'] = {field: actual.get(field) for field in expected if field not in ('tool', 'clarify')}
        except (KeyError, TypeError, ValueError):
            result['conditionMismatches'] = ['invalid_arguments']
    elif not calls and expected.get('clarify') and QUESTION_FOR_DATE.search(spoken):
        result['toolMatches'] = True
    else:
        result['conditionMismatches'] = ['tool']
    result['passes'] = (result['toolMatches'] and not result['conditionMismatches']
                        and not result['unnecessaryRegionQuestion'] and not result['ungroundedBookingClaim'])
    return result


def generation(template, profile, case, reference, original_date):
    body = dict(template)
    body['model'] = profile
    body['input'] = [template['input'][0],
                     {**template['input'][1], 'content': template['input'][1]['content'].replace(original_date, str(reference))},
                     *case.history()]
    body['max_output_tokens'] = MAX_OUTPUT
    return body


def payload_digest(template, scenarios, reference, original_date):
    return hashlib.sha256(json.dumps(
        [generation(template, model, case, reference, original_date) for model in MODELS for _, case in scenarios],
        sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def suite_cases(name, reference):
    if name == 'baseline':
        return list(enumerate(cases(reference), 1))
    return {'verification': verification_cases, 'general': general_cases, 'transitions': transition_cases,
            'transition-holdout': transition_holdout_cases}[name](reference)


def check_suite(template, scenarios):
    tools = {tool['name']: set(tool['parameters']['properties']) for tool in template['tools']}
    inputs = {(case.question, case.previous, json.dumps(case.context, sort_keys=True)) for _, case in scenarios}
    if len(inputs) != len(scenarios) or len({index for index, _ in scenarios}) != len(scenarios):
        raise RuntimeError('The evaluation suite contains duplicate requests or IDs')
    for index, case in scenarios:
        tool = case.expected['tool']
        if tool not in tools or case.expected.keys() - {'tool', 'clarify'} - tools[tool]:
            raise RuntimeError(f'Case {index} expects a tool or argument outside the live schema')


class ProviderError(Exception):
    def __init__(self, status, code, retry=None):
        self.status = status
        self.code = code
        self.retry = retry
        super().__init__(f'HTTP {status} ({code})')


class Provider:
    def __init__(self, key, deadline):
        self.key = key
        self.deadline = deadline
        self.until = 0
        self.lock = threading.Lock()

    def post(self, endpoint, body):
        encoded = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode()
        req = urllib.request.Request('https://api.openai.com/v1/' + endpoint, data=encoded, method='POST',
                                     headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + self.key})
        for attempt in range(7):
            with self.lock:
                wait = self.until - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            if datetime.now(timezone.utc) >= self.deadline:
                raise ProviderError(0, 'free_credit_window_closed')
            try:
                with urllib.request.urlopen(req, timeout=90) as response:
                    return json.load(response)
            except urllib.error.HTTPError as error:
                with error:
                    try:
                        payload = json.loads(error.read(4096))
                        code = payload.get('error', {}).get('code') or 'unknown'
                    except (AttributeError, ValueError):
                        code = 'unknown'
                code = code if isinstance(code, str) and re.fullmatch('[a-z0-9_]{1,80}', code) else 'unknown'
                if (error.code == 429 and code in ('rate_limit_exceeded', 'slow_down') and attempt < 6):
                    retry = error.headers.get('Retry-After', '')
                    delay = float(retry) if re.fullmatch(r'\d+(\.\d+)?', retry) else min(45, 2 ** attempt)
                    if datetime.now(timezone.utc) + timedelta(seconds=delay) >= self.deadline:
                        raise ProviderError(429, 'rate_limit_at_deadline') from None
                    with self.lock:
                        self.until = max(self.until, time.monotonic() + max(1, delay))
                    continue
                raise ProviderError(error.code, code) from None


class Checkpoint:
    def __init__(self, path, date_key, budget):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('CREATE TABLE IF NOT EXISTS config (name TEXT PRIMARY KEY, value TEXT NOT NULL)')
        self.db.execute('''CREATE TABLE IF NOT EXISTS runs (
            profile TEXT, case_id INTEGER, family TEXT, state TEXT, reserve INTEGER,
            input_tokens INTEGER, output_tokens INTEGER, metrics TEXT, PRIMARY KEY (profile, case_id))''')
        self.lock = threading.Lock()
        self.date = date.fromisoformat(self.get('reference_date') or date_key)
        self.set_once('reference_date', str(self.date))
        self.set_once('budget_nanos', str(budget))
        self.budget = budget

    def get(self, name):
        row = self.db.execute('SELECT value FROM config WHERE name=?', (name,)).fetchone()
        return row[0] if row else None

    def set_once(self, name, value):
        self.db.execute('INSERT OR IGNORE INTO config VALUES (?,?)', (name, value))
        if self.get(name) != value:
            raise RuntimeError(f'Checkpoint does not match {name}; choose a new evaluation path')

    def reserve(self, profile, idx, case, tokens):
        rate_in, rate_out = MODELS[profile]
        amount = tokens * rate_in + MAX_OUTPUT * rate_out
        with self.lock:
            self.db.execute('BEGIN IMMEDIATE')
            with self.db:
                totals = self.db.execute('SELECT COALESCE(SUM(reserve),0) FROM runs').fetchone()[0]
                if totals + amount > self.budget:
                    raise RuntimeError('Evaluation budget reached before submitting the next request')
                self.db.execute('INSERT INTO runs VALUES (?,?,?,?,?,?,?,?)',
                                (profile, idx, case.family, 'submitted', amount, tokens, 0, None))

    def finish(self, profile, idx, response, evaluation):
        usage = response.get('usage') or {}
        tokens_in, tokens_out = usage.get('input_tokens'), usage.get('output_tokens')
        prices = MODELS[profile]
        with self.lock:
            if type(tokens_in) is int and type(tokens_out) is int and 0 <= tokens_out <= MAX_OUTPUT:
                amount = tokens_in * prices[0] + tokens_out * prices[1]
                self.db.execute("UPDATE runs SET reserve=?,input_tokens=?,output_tokens=? WHERE profile=? AND case_id=?",
                                (amount, tokens_in, tokens_out, profile, idx))
            self.db.execute("UPDATE runs SET state='received',metrics=? WHERE profile=? AND case_id=?",
                            (json.dumps(evaluation, ensure_ascii=False), profile, idx))

    def reject(self, profile, idx, error):
        # 공급사가 요청을 거부한 경우에만 예약 예산을 돌려줘요. 응답이 유실된 요청은 보수적으로 남겨요.
        with self.lock:
            if error.status in (0, 400, 401, 402, 403, 404, 422, 429):
                self.db.execute('DELETE FROM runs WHERE profile=? AND case_id=?', (profile, idx))

    def summary(self):
        totals = {}
        with self.lock:
            rows = self.db.execute('SELECT profile,family,state,reserve,input_tokens,output_tokens,metrics FROM runs').fetchall()
        for model, family, state, reserve, input_tokens, output_tokens, data in rows:
            stats = totals.setdefault(model, {'received': 0, 'awaitingVerification': 0, 'budgetUpperNanos': 0, 'groups': {}})
            stats['budgetUpperNanos'] += reserve
            if state != 'received':
                stats['awaitingVerification'] += 1
                continue
            stats['received'] += 1
            stats['inputTokens'] = stats.get('inputTokens', 0) + input_tokens
            stats['outputTokens'] = stats.get('outputTokens', 0) + output_tokens
            row = json.loads(data)
            group = stats['groups'].setdefault(family, Counter())
            group.update({'received': 1, 'passes': int(row['passes']), 'repeatedQuestion': int(row['unnecessaryRegionQuestion']),
                          'ungroundedBookingClaim': int(row['ungroundedBookingClaim']), 'toolMismatch': int(not row['toolMatches']),
                          'conditionMismatch': int(bool(row['conditionMismatches'])),
                          'incomplete': int(row['status'] != 'completed')})
        return totals


class BatchProvider:
    def __init__(self, key, deadline):
        self.key = key
        self.deadline = deadline

    def request(self, endpoint, data=None, content_type='application/json', json_response=True):
        if data is not None and datetime.now(timezone.utc) + timedelta(hours=24) > self.deadline:
            raise RuntimeError('The 24-hour batch window would exceed the verified credit deadline')
        request = urllib.request.Request('https://api.openai.com/v1/' + endpoint, data=data,
                                         headers={'Authorization': 'Bearer ' + self.key, 'Content-Type': content_type})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response) if json_response else response.read()
        except urllib.error.HTTPError as failure:
            with failure:
                try:
                    code = json.load(failure).get('error', {}).get('code')
                except (AttributeError, ValueError):
                    code = None
            safe_code = code if isinstance(code, str) and re.fullmatch(r'[a-z0-9_]{1,80}', code) else 'unknown'
            raise ProviderError(failure.code, safe_code) from None

    def upload(self, payload):
        boundary = f'reserve-eval-{uuid4().hex}'
        form = (f'--{boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nbatch\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="reserve-eval.jsonl"\r\n'
                'Content-Type: application/jsonl\r\n\r\n').encode() + payload + f'\r\n--{boundary}--\r\n'.encode()
        return self.request('files', form, f'multipart/form-data; boundary={boundary}')['id']

    def create(self, input_id, run_id):
        return self.request('batches', json.dumps({'input_file_id': input_id, 'endpoint': '/v1/responses',
                            'completion_window': '24h', 'metadata': {'reserve_evaluation': run_id}}).encode())

    def find(self, run_id):
        cursor = ''
        while True:
            page = self.request(f'batches?limit=100{cursor}')
            for job in page['data']:
                if (job.get('metadata') or {}).get('reserve_evaluation') == run_id:
                    return job
            if not page.get('has_more'):
                return None
            cursor = '&after=' + page['last_id']


def batch_input(args, reference):
    saved = contract(args.java)
    template = saved['request']
    scenarios = suite_cases(args.suite, reference)
    check_suite(template, scenarios)
    if args.batch_cases:
        selected = set(args.batch_cases)
        scenarios = [(index, case) for index, case in scenarios if index in selected]
        if len(scenarios) != len(selected):
            raise RuntimeError('One or more requested case IDs do not exist')
    else:
        scenarios = scenarios[:args.limit]
    addition = args.batch_instruction.read_text(encoding='utf-8').strip() if args.batch_instruction else ''
    if len(addition) > 2000:
        raise RuntimeError('Keep candidate instructions under 2,000 characters')
    cases_by_id, records = {}, []
    amount = 0
    rate_in, rate_out = MODELS[args.batch]
    for index, case in scenarios:
        body = generation(template, args.batch, case, reference, saved['date'])
        body.pop('service_tier', None)
        if addition:
            # 정본 프롬프트는 채택을 결정한 뒤에만 바꿔요.
            developer = body['input'][0]
            first, *rest = developer['content']
            body['input'][0] = {**developer, 'content': [{**first, 'text': first['text'].rstrip() + '\n' + addition + '\n'}, *rest]}
        request_id = str(index)
        cases_by_id[request_id] = asdict(case)
        request = json.dumps({'custom_id': request_id, 'method': 'POST', 'url': '/v1/responses', 'body': body},
                             ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
        records.append(request)
        # UTF-8 바이트와 프레이밍 여유를 입력 상한으로 잡고 표준 단가를 적용해요.
        amount += (len(request) + 2048) * rate_in + MAX_OUTPUT * rate_out
    return b'\n'.join(records) + b'\n', cases_by_id, amount


def submit_batch(ledger, provider, args):
    payload, fixtures, amount = batch_input(args, ledger.date)
    digest = hashlib.sha256(payload).hexdigest()
    saved_fixtures = json.dumps(fixtures, ensure_ascii=False, sort_keys=True)
    with ledger.db:
        ledger.db.execute('BEGIN IMMEDIATE')
        existing = ledger.db.execute('SELECT payload_sha, fixtures FROM batches WHERE name=?', (args.batch_name,)).fetchone()
        if existing is not None:
            if existing != (digest, saved_fixtures):
                raise RuntimeError('This batch name already identifies a different evaluation')
            return
        reserved = campaign_reserved(ledger)
        if reserved + amount > ledger.budget:
            raise RuntimeError('The campaign budget is insufficient for this batch')
        run_id = uuid4().hex
        ledger.db.execute('INSERT INTO batches VALUES (?,?,?,?,?,?,NULL,NULL)',
                          (args.batch_name, run_id, args.batch, digest, saved_fixtures, amount))
    # 재시도 전에 메타데이터로 기존 작업을 찾아요. 업로드 응답 유실 시에도 모델 작업을 중복 생성하지 않아요.
    file_id = provider.upload(payload)
    ledger.db.execute('UPDATE batches SET file_id=? WHERE name=?', (file_id, args.batch_name))
    job = provider.create(file_id, run_id)
    ledger.db.execute('UPDATE batches SET batch_id=? WHERE name=?', (job['id'], args.batch_name))


def campaign_reserved(ledger):
    batches = ledger.db.execute('SELECT COALESCE(SUM(reserve),0) FROM batches').fetchone()[0]
    return batches + int(ledger.get('online_check_reserve') or 0)


def batch_summary(provider, job, fixtures, model, reference):
    stats = {'received': 0, 'passes': 0, 'ungraded': 0, 'inputTokens': 0, 'cachedInputTokens': 0, 'outputTokens': 0,
             'repeatedQuestion': 0, 'ungroundedBookingClaim': 0, 'groups': {}, 'review': []}
    seen = set()
    for file_id in (job.get('output_file_id'), job.get('error_file_id')):
        if not file_id:
            continue
        for line in provider.request(f'files/{file_id}/content', json_response=False).splitlines():
            item = json.loads(line)
            idx = item['custom_id']
            if idx in seen or idx not in fixtures:
                raise RuntimeError('Batch results contain an unknown or duplicate case ID')
            seen.add(idx)
            case = Case(**fixtures[idx])
            group = stats['groups'].setdefault(case.family, {'received': 0, 'passes': 0})
            response = item.get('response') or {}
            body = response.get('body') or {}
            usage = body.get('usage') or {}
            stats['inputTokens'] += usage.get('input_tokens') or 0
            stats['cachedInputTokens'] += (usage.get('input_tokens_details') or {}).get('cached_tokens') or 0
            stats['outputTokens'] += usage.get('output_tokens') or 0
            if response.get('status_code') != 200 or item.get('error'):
                error = item.get('error') or body.get('error') or {}
                stats['review'].append({'id': int(idx), 'error': error.get('code') or 'request_failed'})
                continue
            result = score(body, case, reference)
            stats['received'] += 1
            group['received'] += 1
            passed = int(result['passes'])
            stats['passes'] += passed
            group['passes'] += passed
            stats['repeatedQuestion'] += int(result['unnecessaryRegionQuestion'])
            stats['ungroundedBookingClaim'] += int(result['ungroundedBookingClaim'])
            if not passed:
                stats['review'].append({'id': int(idx), 'reason': result['conditionMismatches'], 'tool': result['rawTool']})
    stats['ungraded'] = len(fixtures) - stats['received']
    input_rate, output_rate = MODELS[model]
    stats['batchUsageUpperUsd'] = round((stats['inputTokens'] * input_rate + stats['outputTokens'] * output_rate)
                                        / (2 * NANODOLLAR), 8)
    return stats


def run_batch(args, ledger, provider):
    ledger.db.execute('CREATE TABLE IF NOT EXISTS batches (name TEXT PRIMARY KEY, run_id TEXT NOT NULL, model TEXT NOT NULL, '
                      'payload_sha TEXT NOT NULL, fixtures TEXT NOT NULL, reserve INTEGER NOT NULL, file_id TEXT, batch_id TEXT)')
    ledger.db.execute('CREATE TABLE IF NOT EXISTS batch_summaries (name TEXT PRIMARY KEY, result TEXT NOT NULL)')
    if args.batch:
        submit_batch(ledger, provider, args)
    name = args.batch_name if args.batch else args.batch_status
    row = ledger.db.execute('SELECT run_id, model, fixtures, reserve, batch_id FROM batches WHERE name=?', (name,)).fetchone()
    if row is None:
        raise RuntimeError('Unknown batch name in this campaign')
    run_id, model, saved_fixtures, reserve, batch_id = row
    fixtures = json.loads(saved_fixtures)
    previous = ledger.db.execute('SELECT result FROM batch_summaries WHERE name=?', (name,)).fetchone()
    if previous is not None:
        summary = json.loads(previous[0])
        summary['campaignReservedUsd'] = campaign_reserved(ledger) / NANODOLLAR
        print(json.dumps(summary, ensure_ascii=False), flush=True)
        return
    job = provider.request(f'batches/{batch_id}') if batch_id else provider.find(run_id)
    if job is None:
        raise RuntimeError('Submission has no confirmed job ID. Review provider status before submitting again.')
    ledger.db.execute('UPDATE batches SET batch_id=? WHERE name=?', (job['id'], name))
    summary = {'name': name, 'model': model, 'batchId': job['id'], 'status': job['status'],
               'counts': job.get('request_counts'), 'cases': len(fixtures), 'reservedUsd': reserve / NANODOLLAR,
               'campaignReservedUsd': campaign_reserved(ledger) / NANODOLLAR}
    if job['status'] in ('completed', 'failed', 'expired', 'cancelled'):
        summary.update(batch_summary(provider, job, fixtures, model, ledger.date))
        summary['validationErrors'] = sorted({error.get('code') or 'unknown' for error in (job.get('errors') or {}).get('data', [])})
        ledger.db.execute('INSERT OR IGNORE INTO batch_summaries VALUES (?,?)', (name, json.dumps(summary, ensure_ascii=False)))
    print(json.dumps(summary, ensure_ascii=False), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkpoint', type=Path)
    parser.add_argument('--deadline', type=datetime.fromisoformat)
    parser.add_argument('--budget-usd', type=float, default=10)
    parser.add_argument('--workers', type=int, default=10, choices=range(1, 17))
    parser.add_argument('--limit', type=int, default=1000, metavar='COUNT')
    parser.add_argument('--suite', choices=('baseline', 'verification', 'general', 'transitions', 'transition-holdout'), default='baseline')
    parser.add_argument('--reference-date', type=date.fromisoformat)
    parser.add_argument('--java', default='java')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--summarize', action='store_true')
    mode.add_argument('--dry-run', action='store_true')
    mode.add_argument('--batch', choices=MODELS, metavar='MODEL')
    mode.add_argument('--batch-status', metavar='NAME')
    parser.add_argument('--batch-name', metavar='NAME')
    parser.add_argument('--batch-cases', nargs='+', type=int, metavar='ID')
    parser.add_argument('--batch-instruction', type=Path)
    args = parser.parse_args()
    if not 1 <= args.limit <= 1000 or not 0 < args.budget_usd <= 10:
        parser.error('Use 1–1000 cases and a positive budget up to $10.')
    if args.dry_run:
        saved = contract(args.java)
        reference = args.reference_date or date.fromisoformat(saved['date'])
        scenarios = suite_cases(args.suite, reference)[:args.limit]
        check_suite(saved['request'], scenarios)
        print(json.dumps({'suite': args.suite, 'cases': len(scenarios), 'providerCalls': 0,
                          'groups': Counter(case.family for _, case in scenarios),
                          'payloadSha256': payload_digest(saved['request'], scenarios, reference, saved['date'])}, indent=2))
        return
    if args.checkpoint is None or args.deadline is None or args.deadline.tzinfo is None:
        parser.error('A timezone-aware deadline, 1–1000 cases and a positive budget up to $10 are required.')
    budget = round(args.budget_usd * NANODOLLAR)
    if args.summarize:
        if not args.checkpoint.is_file():
            parser.error('No evaluation checkpoint exists.')
        ledger = Checkpoint(args.checkpoint, args.deadline.date().isoformat(), budget)
        print(json.dumps(ledger.summary(), indent=2))
        return
    key = os.environ.get('OPENAI_API_KEY')
    if not key:
        parser.error('OPENAI_API_KEY must be supplied by the local credential reader.')
    today = datetime.now(timezone(timedelta(hours=9))).date()
    ledger = Checkpoint(args.checkpoint, str(args.reference_date or today), budget)
    if args.reference_date is not None and ledger.date != args.reference_date:
        parser.error('The reference date must match the evaluation checkpoint.')
    if args.batch or args.batch_status:
        if args.batch and not (args.batch_name and re.fullmatch(r'[a-z0-9-]{1,40}', args.batch_name)):
            parser.error('A batch needs a short name using lowercase letters, digits and hyphens.')
        if ledger.db.execute('SELECT 1 FROM runs LIMIT 1').fetchone() is not None:
            parser.error('Use a separate campaign checkpoint for Batch evaluation.')
        ledger.set_once('evaluation_transport', 'batch')
        try:
            run_batch(args, ledger, BatchProvider(key, args.deadline))
        except (ProviderError, OSError, RuntimeError, KeyError, ValueError) as error:
            print(json.dumps({'paused': str(error) if isinstance(error, (ProviderError, RuntimeError)) else type(error).__name__}))
            raise SystemExit(1) from None
        return
    ledger.set_once('evaluation_transport', 'standard')
    prior_contract = ledger.get('request_contract')
    saved = json.loads(prior_contract) if prior_contract else contract(args.java)
    template = saved['request']
    scenarios = suite_cases(args.suite, ledger.date)
    check_suite(template, scenarios)
    ledger.set_once('payload_sha256', payload_digest(template, scenarios, ledger.date, saved['date']))
    ledger.set_once('request_contract', json.dumps(saved, ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    with ledger.lock:
        existing = set(ledger.db.execute('SELECT profile,case_id FROM runs').fetchall())
    tasks = [(model, idx, case) for idx, case in scenarios[:args.limit]
             for model in MODELS if (model, idx) not in existing]
    print(json.dumps({'remaining': len(tasks), 'requestedPerModel': min(args.limit, len(scenarios)), 'date': str(ledger.date),
                      'maxOutputTokens': MAX_OUTPUT}), flush=True)
    provider = Provider(key, args.deadline)
    stop = threading.Event()

    def run(item):
        if stop.is_set():
            return False
        model, idx, case = item
        body = generation(template, model, case, ledger.date, saved['date'])
        count = provider.post('responses/input_tokens', {field: body[field] for field in TOKEN_FIELDS})['input_tokens']
        if type(count) is not int or not 0 < count <= 8192:
            raise RuntimeError('The input-token count is invalid for this evaluation')
        if stop.is_set():
            return False
        ledger.reserve(model, idx, case, count)
        try:
            response = provider.post('responses', body)
        except ProviderError as error:
            ledger.reject(model, idx, error)
            raise
        ledger.finish(model, idx, response, score(response, case, ledger.date))
        return True

    count = 0
    failures = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(run, item) for item in tasks]
        for future in as_completed(futures):
            try:
                count += future.result()
            except (ProviderError, RuntimeError, OSError, ValueError, KeyError) as error:
                stop.set()
                if not failures:
                    summary = str(error) if isinstance(error, (ProviderError, RuntimeError)) else type(error).__name__
                    print(json.dumps({'paused': summary}), flush=True)
                failures.append(error)
            if count and count % 50 == 0 and not failures:
                print(json.dumps({'receivedThisRun': count, 'pendingThisRun': len(tasks) - count}), flush=True)
    print(json.dumps(ledger.summary(), indent=2))
    if failures:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
