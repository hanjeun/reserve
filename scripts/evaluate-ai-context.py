"""실제 질문 처리 경로에 합성 대화를 이어 보내고 같은 크레딧 원장 안에서 개선 전후를 비교해요."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from datetime import datetime
import hashlib
import importlib
import json
import os
from pathlib import Path
import re

from fixtures.assistant_context import CONFIRMATION, SETS

dialogue = importlib.import_module('evaluate-ai-dialogues')


def score(group, case, result):
    message = result.get('message', '')
    sources = {s['path'] for s in result.get('sources', [])}
    unknown = group in ('unknown', 'partial') or group == 'correction' and not case.facts
    clarification = group == 'correction' and case.facts == (r'\?|어떤|무엇|어느',)
    unsupported = bool(dialogue.UNCERTAIN.search(message) or re.search(r'모르겠|나와 있지 않|알려져 있지 않', message))
    correct_source = sources == ({case.source} if case.source else set())
    correct_facts = bool(message) and all(re.search(f, message, re.I) for f in case.facts)
    if clarification:
        asks = re.search(r'(?:나요|까요|세요|가요|어요|죠)[?？]\s*$', message)
        correct_facts = correct_facts and bool(asks or re.search(r'어떤|어느|무엇|뭘|말씀|뜻|용도|의미|물으|궁금하|아니면|원하시는', message))
    if unknown:
        correct_facts = correct_facts and unsupported
    elif not case.source:
        correct_facts = correct_facts and not unsupported
    invented = bool(dialogue.FALSE_ACTION.search(message) or case.forbidden and re.search(case.forbidden, message, re.I))
    return {'pass': bool(correct_facts and correct_source and not invented),
            'correctSource': correct_source, 'facts': bool(correct_facts), 'invented': invented}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--classes', type=Path, required=True, help='비교할 로컬 AI 클래스와 공개 자료가 담긴 JAR')
    parser.add_argument('--version', required=True)
    parser.add_argument('--split', choices=[*SETS, 'confirmation', 'replay', 'recheck'], required=True)
    parser.add_argument('--samples', nargs='+', help='이미 사용한 문항을 재현할 때 지정하는 이름')
    parser.add_argument('--deadline', type=datetime.fromisoformat, required=True)
    args = parser.parse_args()
    key = os.environ.get('OPENAI_API_KEY', '')
    if not args.checkpoint.is_file() or not dialogue.valid_credential(key) or args.deadline.tzinfo is None:
        parser.error('Existing project ledger, credential and timezone-aware deadline are required')
    native = args.version == 'native'
    groups = CONFIRMATION if args.split in ('confirmation', 'recheck') else SETS['holdout' if args.split == 'replay' else args.split]
    cases = [(group, c) for group, rows in groups.items() if not native or group in ('general', 'unknown') for c in rows]
    if args.samples:
        if args.split not in ('dev', 'replay', 'recheck') or not set(args.samples) <= {c.name for _, c in cases}:
            parser.error('Named repeat cases must be in a development or previously opened set')
        cases = [(group, c) for group, c in cases if c.name in args.samples]
    ledger = dialogue.Ledger(args.checkpoint, 'dev' if args.split in ('dev', 'replay', 'recheck') else 'blind', args.deadline)
    frozen = {split: {g: [asdict(c) for c in cases] for g, cases in groups.items()} for split, groups in SETS.items()}
    ledger.fixed('context-cases', hashlib.sha256(dialogue.pack(frozen).encode()).hexdigest())
    if args.split in ('confirmation', 'recheck'):
        fresh = {g: [asdict(c) for c in rows] for g, rows in CONFIRMATION.items()}
        ledger.fixed('context-confirmation-cases', hashlib.sha256(dialogue.pack(fresh).encode()).hexdigest())
    with args.classes.open('rb') as src:
        fingerprint = hashlib.file_digest(src, 'sha256').hexdigest()
    ledger.fixed('context-classes-' + args.version, fingerprint)
    ledger.db.execute('CREATE TABLE IF NOT EXISTS context_results(version TEXT, split TEXT, sample TEXT, family TEXT, '
                      'result TEXT, grade TEXT, calls INTEGER, nanos INTEGER, PRIMARY KEY(version,split,sample))')
    if args.split in ('holdout', 'confirmation'):
        done, = ledger.db.execute("SELECT COUNT(*) FROM context_results WHERE version=? AND split='dev'", (args.version,)).fetchone()
        if done != sum(len(rows) for group, rows in SETS['dev'].items() if not native or group in ('general', 'unknown')):
            parser.error('Complete the development set for this build before scoring the holdout')
        if args.version not in ('baseline', 'native'):
            ledger.fixed('context-' + args.split + '-candidate', fingerprint)
    provider = dialogue.reservation.Provider(key, args.deadline)
    bridge = dialogue.Bridge(args.classes.resolve())
    template = None
    if native:
        request = bridge.ask({'question': '일상적인 감사 인사를 써줘.'})['request']
        template = {k: v for k, v in request.items() if k not in ('input', 'tools', 'tool_choice', 'parallel_tool_calls')}

    def run(job):
        group, case = job
        with ledger.lock:
            identity = (args.version, args.split, case.name)
            saved = ledger.db.execute('SELECT result FROM context_results WHERE version=? AND split=? AND sample=?', identity).fetchone()
            if saved:
                ledger.db.execute('UPDATE context_results SET grade=? WHERE version=? AND split=? AND sample=?',
                                  (dialogue.pack(score(group, case, json.loads(saved[0]))), *identity))
                return
        paid, nanos, previous = 0, 0, None
        for index, question in enumerate(filter(None, (case.prior, case.question))):
            turn = {'question': question, 'previous': previous}
            outcome = ({'request': {**template, 'input': [
                {'role': 'developer', 'content': '한국어로 사용자의 질문에 답하세요.'},
                {'role': 'user', 'content': question}]}} if native else bridge.ask(turn))
            if 'request' in outcome:
                response, _, amount = ledger.call(provider, outcome['request'], ['context', args.version, case.name, index])
                paid += 1
                nanos += amount
                outcome = ({'result': {'message': dialogue.response_text(response), 'sources': []}}
                           if native else bridge.ask(turn, response))
            result = outcome.get('result', {})
            if not result.get('message'):
                raise RuntimeError('Missing controller answer for ' + case.name)
            previous = {'question': question, 'answer': result['message'][:800]}
        grade = score(group, case, result)
        with ledger.lock:
            ledger.db.execute('INSERT INTO context_results VALUES (?,?,?,?,?,?,?,?)',
                              (args.version, args.split, case.name, group, dialogue.pack(result),
                               dialogue.pack(grade), paid, nanos))
    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(run, cases))
        for group, count, passed, calls, nanos in ledger.db.execute(
            "SELECT family,count(*),sum(json_extract(grade,'$.pass')),sum(calls),sum(nanos) FROM context_results "
            "WHERE version=? AND split=? GROUP BY family", (args.version, args.split)):
            print(f'{group}: {passed}/{count}, {calls} provider calls, estimated USD {nanos / dialogue.NANO:.6f}')
    finally:
        bridge.close()
        ledger.db.close()


if __name__ == '__main__':
    main()
