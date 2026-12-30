import latin from 'pretendard/dist/web/variable/woff2-dynamic-subset/PretendardVariable.subset.91.woff2?inline';

const policy = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\';';
const mark = /<span style="font-size:20px;font-weight:800;color:#3182f6;(?:font-family:Pretendard,[^";<>]{1,200};)?">RESERVE<\/span>/;

// 격리된 발신 미리보기에서만 앱의 영문 서브셋을 사용해요. 원문·전송 HTML에는 글꼴을 넣지 않아요.
export function withMailWordmark(srcDoc: string) {
    if (!srcDoc.includes(policy) || !mark.test(srcDoc)) return srcDoc;
    const preview = srcDoc.replace(mark, span => span.replace('<span', '<span class="reserve-mail-wordmark"'));
    const style = '<style>@font-face{font-family:ReserveMail;src:url("' + latin + '") format("woff2");' +
        'font-weight:45 920;font-display:swap}' +
        '.reserve-mail-wordmark{font-family:ReserveMail,Pretendard,"Pretendard Variable",-apple-system,sans-serif!important}</style>';
    return preview.replace(policy, policy + ' font-src data:;').replace('</head>', style + '</head>');
}
