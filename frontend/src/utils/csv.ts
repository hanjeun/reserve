import downloadBlob from './downloadBlob';

type CsvColumn<Row> = { key: keyof Row; label: string };

const FORMULA_PREFIX = /^[\s\p{Cc}]*[=+@-]/u;

const csvCell = (value: unknown) => {
    if (value == null) return '';
    // 실제 숫자는 수식 문자열과 구분해 음수·소수도 그대로 내보낸다.
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    const text = String(value);
    const safe = FORMULA_PREFIX.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
};

/** 표시용 render/단위·천 단위 구분 대신 각 필드의 원래 값을 CSV로 직렬화한다. */
export const serializeCsv = <Row extends object>(columns: readonly CsvColumn<Row>[], rows: readonly Row[]) => '\uFEFF' + [
    columns.map(column => csvCell(column.label)).join(','),
    ...rows.map(row => columns.map(column => csvCell(row[column.key])).join(',')),
].join('\r\n') + '\r\n';

export const downloadCsvBlob = downloadBlob;

export const downloadCsv = <Row extends object>(filename: string, columns: readonly CsvColumn<Row>[], rows: readonly Row[]) => {
    downloadCsvBlob(filename, new Blob([serializeCsv(columns, rows)], { type: 'text/csv;charset=utf-8' }));
};
