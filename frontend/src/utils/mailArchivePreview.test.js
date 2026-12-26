import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { mailArchivePreview } from './mailArchivePreview';
import { mailUploadError, mailDownloadName } from './mailAttachments';

it('문서 본문과 프레젠테이션은 텍스트만 읽고 ZIP은 파일명만 표시해요', () => {
    const office = zipSync({
        'word/document.xml': strToU8('<w:body xmlns:w="word"><w:p><w:t>안내</w:t><w:t>문</w:t></w:p></w:body>'),
        'ppt/slides/slide10.xml': strToU8('<p><t>10쪽</t></p>'),
        'ppt/slides/slide2.xml': strToU8('<p><t>2쪽</t></p>'),
    });
    expect(mailArchivePreview(office, 'docx')).toBe('안내문');
    expect(mailArchivePreview(office, 'pptx')).toBe('2쪽\n\n10쪽');
    expect(mailArchivePreview(office, 'zip')).toBe('word/document.xml\nppt/slides/slide10.xml\nppt/slides/slide2.xml');
});

it('첫 번째 시트의 공유 문자열과 저장된 값을 표시해요', () => {
    const book = zipSync({
        'xl/sharedStrings.xml': strToU8('<sst><si><t>인원</t></si></sst>'),
        'xl/worksheets/sheet1.xml': strToU8('<sheet><row><c t="s"><v>0</v></c><c><v>12</v></c></row></sheet>'),
    });
    expect(mailArchivePreview(book, 'xlsx')).toBe('인원\t12');
});

it('외부 참조와 과도한 압축 해제를 거부해요', () => {
    const office = bytes => mailArchivePreview(zipSync({ 'word/document.xml': bytes }), 'docx');
    expect(() => office(strToU8('<!DOCTYPE p><p><t>text</t></p>'))).toThrow();
    expect(() => office(strToU8('<p>'.repeat(60) + '<t>text</t>' + '</p>'.repeat(60)))).toThrow('Complex Office data');
    expect(() => office(strToU8('<p><t><t>text</t></t></p>'))).toThrow('Invalid text');
    expect(() => office(new Uint8Array(2 * 1024 * 1024 + 1))).toThrow();
});

it('파일 개수와 MIME 불일치를 검사하고 다운로드 이름의 경로와 방향 제어 문자를 제거해요', () => {
    const file = { size: 1, type: 'text/plain', name: '내용.txt' };
    expect(mailUploadError(Array(6).fill(file))).toBe('');
    expect(mailUploadError(Array(7).fill(file))).toContain('6개');
    expect(mailUploadError([{ ...file, type: 'text/html' }])).toContain('파일을 첨부');
    expect(mailDownloadName('../file\u202e.pdf', 'application/pdf')).toBe('.._file_.pdf');
    expect(mailDownloadName('file.html', 'application/pdf')).toBe('file.html.bin');
});
