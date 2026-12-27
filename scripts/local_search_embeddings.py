"""로컬 가게 검색의 임베딩 모델을 준비하고 표준 입출력으로 실행한다."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import urllib.request

MODEL_REVISION = '614241f622f53c4eeff9890bdc4f31cfecc418b3'
MODEL_NAME = 'model_qint8_avx512_vnni.onnx'
MODEL_FILES = {
    MODEL_NAME: 'dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88',
    'tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
}
PARAPHRASE_REVISION = 'e8f8c211226b894fcb81acc59f3b34ba3efd5f42'
MODEL_VERSION = f'{MODEL_REVISION[:12]}-{PARAPHRASE_REVISION[:12]}-query-v1'
PARAPHRASE_FILES = {
    MODEL_NAME: '783fea82d71a58179b830a4dbd2d58447e640609e98eedf9ffa12622d375a672',
    'tokenizer.json': '2c3387be76557bd40970cec13153b3bbf80407865484b209e655e5e4729076b8',
}


def checked(path, expected):
    if not path.is_file():
        return False
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest() == expected


def fetch_model(directory, repository, revision, files, tokenizer_folder):
    directory.mkdir(parents=True, exist_ok=True)
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for filename, expected in files.items():
        target = directory / filename
        if checked(target, expected):
            continue
        partial = target.with_suffix(target.suffix + '.part')
        folder = tokenizer_folder if filename == 'tokenizer.json' else 'onnx/'
        url = f'https://huggingface.co/{repository}/resolve/{revision}/{folder}{filename}'
        try:
            with http.open(url, timeout=60) as response, partial.open('wb') as output:
                shutil.copyfileobj(response, output)
            if not checked(partial, expected):
                raise RuntimeError('Embedding artifact hash mismatch')
            partial.replace(target)
        finally:
            partial.unlink(missing_ok=True)


class LocalEmbeddingModel:
    def __init__(self, directory, files):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        if not all(checked(directory / name, expected) for name, expected in files.items()):
            raise RuntimeError('Local embedding artifacts are missing or have changed')
        self.np = np
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.add_session_config_entry("session.inter_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(directory / MODEL_NAME),
                                            sess_options=options, providers=['CPUExecutionProvider'])
        self.inputs = {value.name for value in self.session.get_inputs()}
        self.tokenizer = Tokenizer.from_file(str(directory / 'tokenizer.json'))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.enable_padding(pad_id=1, pad_token='<pad>')

    def embed(self, texts):
        # 동적 양자화 배율이 같은 묶음의 다른 문장에 영향을 받지 않도록 한 문장씩 계산한다.
        return self.np.stack([self.embed_text(text) for text in texts])

    def embed_text(self, text):
        np = self.np
        encoded = self.tokenizer.encode(text)
        mask = np.asarray([encoded.attention_mask], dtype=np.int64)
        inputs = {'input_ids': np.asarray([encoded.ids], dtype=np.int64), 'attention_mask': mask}
        if 'token_type_ids' in self.inputs:
            inputs['token_type_ids'] = np.zeros_like(mask)
        states = self.session.run(None, inputs)[0][0]
        # 단문 입력에서는 패딩이 거의 없어 전체 은닉 상태의 배율 사본을 만들 필요가 없어요.
        active = states if mask.all() else states[mask[0].astype(bool)]
        pooled = active.mean(axis=0, dtype=np.float64)
        length = np.linalg.norm(pooled)
        if len(pooled) != 384 or not np.isfinite(length) or length <= 0:
            raise ValueError('Invalid local embedding')
        return pooled / length


def embed_batch(model, paraphrase, inputs):
    if not (isinstance(inputs, list) and 1 <= len(inputs) <= 11
            and all(isinstance(text, str) and text.strip() and len(text) <= 350 for text in inputs)):
        raise ValueError('Invalid local embedding batch')
    # 한 요청 안에서만 중복 계산을 생략하고 입력 순서를 복원해요.
    unique = list(dict.fromkeys(inputs))
    query_vectors = model.embed(['query: ' + text for text in unique])
    vectors = model.np.concatenate((query_vectors, paraphrase.embed(unique)), axis=1).tolist()
    by_text = dict(zip(unique, vectors, strict=True))
    return [by_text[text] for text in inputs]


def serve(directory):
    model = LocalEmbeddingModel(directory, MODEL_FILES)
    paraphrase = LocalEmbeddingModel(directory / 'paraphrase', PARAPHRASE_FILES)
    for line in iter(lambda: sys.stdin.buffer.readline(25_000), b''):
        vectors = embed_batch(model, paraphrase, json.loads(line))
        print(json.dumps(vectors, allow_nan=False, separators=(',', ':')), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['prepare', 'serve'])
    parser.add_argument('directory', type=Path)
    parser.add_argument('--expected-version')
    arguments = parser.parse_args()
    if arguments.expected_version is not None and arguments.expected_version != MODEL_VERSION:
        parser.error('Incompatible local embedding model version')
    if arguments.mode == 'prepare':
        fetch_model(arguments.directory, 'intfloat/multilingual-e5-small', MODEL_REVISION, MODEL_FILES, 'onnx/')
        fetch_model(arguments.directory / 'paraphrase', 'sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2',
                    PARAPHRASE_REVISION, PARAPHRASE_FILES, '')
    else:
        serve(arguments.directory)
