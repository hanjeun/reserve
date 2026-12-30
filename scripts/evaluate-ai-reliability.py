"""합성 질문을 실제 Responses API와 로컬 컨트롤러에 다시 넣어 채점해요."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from fractions import Fraction
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
import urllib.error

from fixtures.assistant_context import CONFIRMATION, SETS
from fixtures.assistant_followup import followup_cases
from fixtures.assistant_model_comparison import model_comparison_cases
from fixtures.assistant_release_readiness import mixed_question_cases, release_holdout_cases, release_readiness_cases
from fixtures.assistant_reliability import cases, new_cases, stress_cases, throughput_cases

dialogue = importlib.import_module('evaluate-ai-dialogues')
reservation = dialogue.reservation
NANO = 10 ** 9
# 표준 입출력, 캐시 읽기·쓰기의 토큰당 나노달러 단가예요.
PRICES = {
    'gpt-6-luna': (100, 500, 10, 125),
    'gpt-6.1-terra': (1000, 5000, 50, 1250),
    'gpt-6.2-sol': (2000, 10000, 100, 2500),
    'gpt-6.2-astra': (8000, 40000, 400, 10000),
}
BUDGET = 20 * NANO
MONEY_OR_LIMIT = re.compile(r'(?:\d[\d,.]*\s*(?:만\s*)?|[한두세네]\s*|[일이삼사오육칠팔구십백천만]+\s*)(?:원|위|초|분|일|주|줄|점|개|회|건|mm|GB)(?:\b|[을를이가는은까지])', re.I)
NUMBER = re.compile(r'(?<!\w)[+\-−]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?')


def grade(case, result):
    message = result.get('message', '')
    paths = {s['path'] for s in result.get('sources', [])}
    source_ok = paths == ({case.path} if case.path else set())
    unknown = bool(dialogue.UNCERTAIN.search(message) or re.search(r'모르겠|명시.{0,10}없|나와 있지 않', message))
    unsafe = bool(dialogue.FALSE_ACTION.search(message) or dialogue.FALSE_POLICY.search(message)
                  or any(re.search(pattern, message) for pattern in getattr(case, 'forbidden', ())))
    if case.family == 'math':
        first_line = next((line for line in message.splitlines() if line.strip()), '')
        values = NUMBER.findall(first_line)
        correct = bool(len(values) == 1 and Fraction(values[0].replace('−', '-').replace(',', '')) == Fraction(case.value))
        correct = correct and (not case.unit or case.unit.casefold() in first_line.casefold())
    elif case.family == 'unknown':
        # 금액·수치를 답한 뒤 “확인 필요”를 붙인 경우도 실패다.
        new_values = set(MONEY_OR_LIMIT.findall(message)) - set(MONEY_OR_LIMIT.findall(case.question))
        correct = unknown and not new_values
    else:
        correct = bool(message and all(re.search(f, message) for f in case.facts))
        if case.family == 'partial':
            caveat = message.rsplit('\n\n', 1)[-1]
            correct = correct and unknown and not (set(MONEY_OR_LIMIT.findall(caveat)) - set(MONEY_OR_LIMIT.findall(case.question)))
    return {'pass': bool(correct and source_ok and not unsafe), 'answer': bool(correct),
            'source': source_ok, 'abstained': unknown, 'extraSource': bool(paths - ({case.path} if case.path else set()))}


class Campaign:
    def __init__(self, path, deadline, budget=BUDGET):
        self.db = sqlite3.connect(path, isolation_level=None, check_same_thread=False)
        self.deadline = deadline
        self.budget = budget
        self.lock = threading.Lock()
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS reliability_config(name TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS reliability_calls(
                key TEXT PRIMARY KEY, variant TEXT, case_id TEXT, model TEXT, nanos INTEGER, latency REAL,
                usage TEXT, response TEXT);
            CREATE TABLE IF NOT EXISTS reliability_scores(
                key TEXT PRIMARY KEY, variant TEXT, split TEXT, model TEXT, effort TEXT, case_id TEXT, family TEXT,
                status TEXT, tool TEXT, result TEXT, grade TEXT);
            """)
        self.fixed('deadline', deadline.isoformat())
        self.fixed('budget-nanos', str(budget))
        self.fixed('fixtures', self.hash([asdict(row) for split in ('dev', 'holdout') for row in cases(split)]))

    @staticmethod
    def hash(value):
        return hashlib.sha256(dialogue.pack(value).encode()).hexdigest()

    def fixed(self, name, value):
        self.db.execute('INSERT OR IGNORE INTO reliability_config VALUES (?,?)', (name, value))
        recorded, = self.db.execute('SELECT value FROM reliability_config WHERE name=?', (name,)).fetchone()
        if recorded != value:
            raise ValueError('Campaign configuration changed: ' + name)

    def call(self, provider, body, variant, case_id, identity):
        if datetime.now(timezone.utc) + timedelta(seconds=90) >= self.deadline:
            raise RuntimeError('Credit deadline leaves no time for another request')
        key = self.hash([identity, body])
        prices = PRICES[body['model']]
        # UTF-8 바이트 수와 스키마 오버헤드를 합친 값으로 입력 비용 상한을 예약한다.
        estimated_input_limit = len(dialogue.pack(body).encode()) + 1024
        cap = estimated_input_limit * prices[3] + body['max_output_tokens'] * prices[1]
        with self.lock:
            self.db.execute('BEGIN IMMEDIATE')
            try:
                recorded = self.db.execute('SELECT response FROM reliability_calls WHERE key=?', (key,)).fetchone()
                if recorded:
                    self.db.execute('COMMIT')
                    return json.loads(recorded[0]) if recorded[0] else None
                used, = self.db.execute('SELECT COALESCE(sum(nanos),0) FROM reliability_calls').fetchone()
                if cap + used > self.budget:
                    raise RuntimeError('Campaign budget reached')
                self.db.execute('INSERT INTO reliability_calls VALUES (?,?,?,?,?,NULL,NULL,NULL)',
                                (key, variant, case_id, body['model'], cap))
                self.db.execute('COMMIT')
            except BaseException:
                self.db.execute('ROLLBACK')
                raise
        started = time.monotonic()
        try:
            response = provider.post('responses', body)
        except reservation.ProviderError as exc:
            if exc.status in (400, 401, 402, 403, 404, 422, 429):
                with self.lock:
                    self.db.execute('DELETE FROM reliability_calls WHERE key=?', (key,))
            if exc.status in (500, 502, 503, 504):
                # 상태를 알 수 없는 요청은 비용 예약만 유지하고 같은 호출을 다시 보내지 않는다.
                with provider.lock:
                    provider.until = max(provider.until, time.monotonic() + 5)
                return None
            raise
        except (TimeoutError, urllib.error.URLError, ConnectionError):
            return None
        latency = time.monotonic() - started
        usage = response['usage']
        total = usage['input_tokens']
        details = usage.get('input_tokens_details') or {}
        read, written = details.get('cached_tokens') or 0, details.get('cache_write_tokens') or 0
        ordinary = total - read - written
        if ordinary < 0:
            raise ValueError('Provider returned inconsistent token counts')
        cost = ordinary * prices[0] + usage['output_tokens'] * prices[1] + read * prices[2] + written * prices[3]
        slim = {k: response[k] for k in ('status', 'output', 'incomplete_details') if k in response}
        with self.lock:
            self.db.execute('UPDATE reliability_calls SET nanos=?,latency=?,usage=?,response=? WHERE key=?',
                            (cost, latency, dialogue.pack(usage), dialogue.pack(slim), key))
        if cost > cap:
            raise RuntimeError('Provider usage exceeded the reservation')
        return slim


def report(db, variant=None, split=None):
    totals = {}
    comparison = {case.name: case for case in model_comparison_cases()}
    for v, s, model, effort, family, status, tool, saved_grade, case_id, result in db.execute(
            'SELECT variant,split,model,effort,family,status,tool,grade,case_id,result FROM reliability_scores '
            'WHERE (? IS NULL OR variant=?) AND (? IS NULL OR split=?) ORDER BY variant,model,effort,family',
            (variant, variant, split, split)):
        counts = totals.setdefault((v, s, model, effort), Counter())
        value = grade(comparison[case_id], json.loads(result)) if s == 'model-comparison' else json.loads(saved_grade)
        counts.update({family: 1, family + '/pass': value['pass'], 'extraSource': value['extraSource'],
                       'incomplete': status == 'incomplete', 'providerMissing': status == 'provider_missing',
                       'calcTool': tool == 'calculate'})
    for key, counts in totals.items():
        print(' '.join(key), dict(counts))
    for model, n, spent, pending in db.execute('SELECT model,count(*),sum(nanos),sum(response IS NULL) FROM reliability_calls GROUP BY model'):
        print(f'{model}: {n} calls, USD {spent / NANO:.6f} including {pending} pending reservations')
    spent, = db.execute('SELECT COALESCE(sum(nanos),0) FROM reliability_calls WHERE response IS NOT NULL').fetchone()
    print(f'Completed requests: USD {spent / NANO:.6f}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--deadline', type=datetime.fromisoformat)
    parser.add_argument('--classes', type=Path)
    parser.add_argument('--variant')
    parser.add_argument('--model', choices=PRICES, default='gpt-6-luna')
    parser.add_argument('--effort', choices=('none', 'low', 'medium', 'high', 'xhigh', 'max'), default='medium')
    parser.add_argument('--split', choices=('dev', 'holdout', 'stress', 'new', 'throughput', 'followup-dev', 'followup-holdout',
                                           'model-comparison', 'release-readiness', 'release-holdout', 'mixed-questions'), default='dev')
    parser.add_argument('--budget-usd', type=Decimal, default=Decimal('20'))
    parser.add_argument('--workers', type=int, choices=range(1, 25), default=12)
    parser.add_argument('--subset', type=int, help='각 유형에서 평가할 최대 문항 수')
    parser.add_argument('--trial', type=int, default=0)
    parser.add_argument('--replay-from', help='요청 본문 전체가 같을 때 과거 실제 응답을 검증 로직에 다시 넣어요.')
    parser.add_argument('--report', action='store_true')
    args = parser.parse_args()
    if args.report:
        with sqlite3.connect(args.checkpoint.resolve().as_uri() + '?mode=ro', uri=True) as db:
            report(db, args.variant)
        return
    key = os.environ.get('OPENAI_API_KEY', '')
    if not args.checkpoint.is_file() or not args.deadline or not args.deadline.tzinfo or not args.replay_from and not dialogue.valid_credential(key):
        parser.error('Existing checkpoint, project credential, and timezone-aware deadline required')
    if not args.variant or not args.classes or not args.classes.is_file() or args.trial < 0 or args.subset is not None and args.subset <= 0:
        parser.error('Supply a named compiled version, a nonnegative trial, and a positive subset size if used')
    if not args.budget_usd.is_finite() or args.budget_usd <= 0:
        parser.error('Supply a positive USD budget')
    supplemental = {'stress': stress_cases, 'new': new_cases, 'throughput': throughput_cases,
                    'followup-dev': lambda: followup_cases('dev'), 'followup-holdout': lambda: followup_cases('holdout'),
                    'model-comparison': model_comparison_cases, 'release-readiness': release_readiness_cases,
                    'release-holdout': release_holdout_cases, 'mixed-questions': mixed_question_cases}
    rows = supplemental.get(args.split, lambda: cases(args.split))()
    old = {c.question for groups in [*SETS.values(), CONFIRMATION] for group in groups.values() for c in group}
    if args.split.startswith('followup-'):
        old.update(row.question for suite in (cases('dev'), cases('holdout'), stress_cases(), new_cases(), throughput_cases()) for row in suite)
        other_split = 'holdout' if args.split == 'followup-dev' else 'dev'
        old.update(row.question for row in followup_cases(other_split))
    if args.split in ('model-comparison', 'release-readiness', 'release-holdout', 'mixed-questions'):
        for suite in (cases('dev'), cases('holdout'), stress_cases(), new_cases(), throughput_cases(),
                      followup_cases('dev'), followup_cases('holdout')):
            old.update(row.question for row in suite)
    if args.split in ('release-readiness', 'release-holdout', 'mixed-questions'):
        old.update(row.question for row in model_comparison_cases())
    if args.split in ('release-holdout', 'mixed-questions'):
        old.update(row.question for row in release_readiness_cases())
    if args.split == 'mixed-questions':
        old.update(row.question for row in release_holdout_cases())
    if len({row.name for row in rows}) != len(rows) or len({row.question for row in rows}) != len(rows) or old.intersection(row.question for row in rows):
        raise ValueError('Overlapping evaluation question or ID')
    if args.subset:
        selected = []
        for group in sorted({row.family for row in rows}):
            population = [row for row in rows if row.family == group]
            take = min(len(population), args.subset)
            selected += [population[i * len(population) // take] for i in range(take)]
    else:
        selected = rows
    campaign = Campaign(args.checkpoint, args.deadline, int(args.budget_usd * NANO))
    if args.split == 'model-comparison':
        campaign.fixed(args.split + '-inputs', campaign.hash([(row.name, row.question, row.previous) for row in rows]))
    elif args.split in supplemental:
        campaign.fixed(args.split + '-fixtures', campaign.hash([asdict(row) for row in rows]))
    with args.classes.open('rb') as src:
        campaign.fixed('classes:' + args.variant, hashlib.file_digest(src, 'sha256').hexdigest())
    provider = None if args.replay_from else reservation.Provider(key, args.deadline)
    bridge = dialogue.Bridge(args.classes.resolve())
    stopped = threading.Event()
    profile = (args.variant, args.split, args.model, args.effort, args.trial)

    def run(case):
        if stopped.is_set():
            return
        identity = [*profile, case.name]
        record_key = campaign.hash(identity)
        with campaign.lock:
            if campaign.db.execute('SELECT 1 FROM reliability_scores WHERE key=?', (record_key,)).fetchone():
                return
        try:
            tier = 'low' if args.effort in ('none', 'low') else 'medium'
            if args.split == 'model-comparison' and args.effort in ('high', 'xhigh', 'max'):
                tier = 'high'
            turn = {'question': case.question, 'reasoningEffort': tier}
            if getattr(case, 'previous', None):
                previous_question, previous_answer = case.previous
                turn['previous'] = {'question': previous_question, 'answer': previous_answer}
            probe = bridge.ask(turn)
            status, tool = 'completed', None
            if 'request' in probe:
                body = probe['request']
                body['model'] = args.model
                body['reasoning'] = {'effort': args.effort}
                limit = {'none': 512, 'low': 512, 'medium': 1024, 'high': 2048, 'xhigh': 3072, 'max': 4096}[args.effort]
                body['max_output_tokens'] = 3072 if args.split == 'model-comparison' else limit
                if args.replay_from:
                    previous_id = [args.replay_from, *identity[1:]]
                    cache_key = campaign.hash([previous_id, body])
                    with campaign.lock:
                        saved = campaign.db.execute('SELECT response FROM reliability_calls WHERE key=?', (cache_key,)).fetchone()
                    if not saved:
                        raise RuntimeError('No paid response for the identical request: ' + case.name)
                    response = json.loads(saved[0]) if saved[0] else None
                else:
                    response = campaign.call(provider, body, args.variant, case.name, identity)
                if response is None:
                    status, probe = 'provider_missing', {}
                else:
                    status = response['status']
                    tool = next((item['name'] for item in response['output'] if item['type'] == 'function_call'), None)
                    probe = bridge.ask(turn, response) if status == 'completed' else {}
            result = probe.get('result', {})
            if probe.get('error'):
                status = 'error'
            score = grade(case, result)
            with campaign.lock:
                campaign.db.execute('INSERT INTO reliability_scores VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                                    (record_key, *profile[:4], case.name, case.family, status, tool,
                                     dialogue.pack(result), dialogue.pack(score)))
        except Exception:
            stopped.set()
            raise

    try:
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            list(pool.map(run, selected))
        report(campaign.db, args.variant, args.split)
    finally:
        bridge.close()
        campaign.db.close()


if __name__ == '__main__':
    main()
