import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Form } from 'antd';
import { arrayMove } from '@dnd-kit/sortable';
import ChatComposer from '../src/components/chat/ChatComposer';
import Button from '../src/components/common/Button';
import FieldRequirement from '../src/components/common/FieldRequirement';
import FormTextArea from '../src/components/common/FormTextArea';
import { PageDescription, PageTitle } from '../src/components/common/PageTypography';
import PhotoAttachControl from '../src/components/feed/PhotoAttachControl';
import useDocumentTitle from '../src/hooks/useDocumentTitle';
import useMessage from '../src/hooks/useMessage';
import { reorderFeedPhotos } from '../src/utils/feedPhoto';
import { imageFileError } from '../src/utils/imageUploadPolicy';

const SAMPLE_SIZES = [
    { name: '가로 사진.jpg', width: 480, height: 270 },
    { name: '긴 세로 사진.jpg', width: 216, height: 520 },
    { name: '파노라마.jpg', width: 800, height: 180 },
];
const BENEFIT_LIMIT = 6;
const BENEFIT_MAX_BYTES = 7 * 1024 * 1024;
const sampleEntries = files => files.map((file, index) => ({ uid: `sample-${index}`, file }));

async function loadExamples() {
    const image = new Image();
    image.src = '/images/discovery-v3/dining-cover.webp';
    await image.decode();
    return Promise.all(SAMPLE_SIZES.map(({ name, width, height }) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
        const scaledWidth = image.naturalWidth * scale;
        const scaledHeight = image.naturalHeight * scale;
        canvas.getContext('2d').drawImage(image, (width - scaledWidth) / 2, (height - scaledHeight) / 2, scaledWidth, scaledHeight);
        return new Promise((resolve, reject) => canvas.toBlob(blob => {
            if (blob) resolve(new File([blob], name, { type: blob.type }));
            else reject(new Error('Could not encode a sample photo'));
        }, 'image/jpeg', 0.88));
    }));
}

function AttachmentControls({ samples }) {
    const [chatFiles, setChatFiles] = useState(samples);
    const [benefitPhotos, setBenefitPhotos] = useState(() => sampleEntries(samples));
    const [draft, setDraft] = useState('');
    const nextPhotoId = useRef(0);
    const { message } = useMessage();
    const moveChatPhoto = (source, target) => setChatFiles(current => {
        const from = current.indexOf(source);
        const to = current.indexOf(target);
        return from >= 0 && to >= 0 ? arrayMove(current, from, to) : current;
    });
    const addBenefitPhotos = files => {
        const error = files.map(file => imageFileError(file, BENEFIT_MAX_BYTES)).find(Boolean);
        if (error || benefitPhotos.length + files.length > BENEFIT_LIMIT) {
            message.error(error ?? `사진은 ${BENEFIT_LIMIT}장까지 선택할 수 있어요.`);
            return;
        }
        const entries = files.map(file => ({ uid: `photo-${nextPhotoId.current++}`, file }));
        setBenefitPhotos(current => [...current, ...entries]);
    };
    return <>
        {samples.length ? <Button variant="secondary" size="sm" onClick={() => {
            setChatFiles(samples);
            setBenefitPhotos(sampleEntries(samples));
        }}>예시 사진 다시 넣기</Button> : <p role="status">예시 사진을 불러오지 못했어요. 파일을 직접 선택할 수 있어요.</p>}
        <section aria-labelledby="photo-demo-chat" style={{ marginBlock: 24 }}>
            <h2 id="photo-demo-chat">채팅 첨부</h2>
            <ChatComposer value={draft} onChange={setDraft} sendText="예시 입력 비우기"
                onSend={() => { setDraft(''); setChatFiles([]); }} imageEnabled draftScope="photo-preview"
                files={chatFiles} onFilesChange={files => setChatFiles(current => [...current, ...files])}
                onRemoveFile={file => setChatFiles(current => current.filter(item => item !== file))}
                onMovePhoto={moveChatPhoto} />
        </section>
        <section aria-labelledby="photo-demo-benefit">
            <h2 id="photo-demo-benefit">가게 소식 작성</h2>
            <PhotoAttachControl enabled required label="혜택 사진" images={benefitPhotos}
                maxImages={BENEFIT_LIMIT} maxBytes={BENEFIT_MAX_BYTES} onSelect={addBenefitPhotos}
                onRemove={uid => setBenefitPhotos(current => current.filter(photo => photo.uid !== uid))}
                onReorder={order => setBenefitPhotos(current => reorderFeedPhotos(current, order))} />
            <Form layout="vertical" requiredMark={false}>
                <Form.Item name="conditions" label={<span>이용 조건 <FieldRequirement /></span>}>
                    <FormTextArea rows={2} />
                </Form.Item>
            </Form>
        </section>
    </>;
}
AttachmentControls.propTypes = { samples: PropTypes.arrayOf(PropTypes.object).isRequired };

export default function PhotoAttachmentsPreview() {
    const [samples, setSamples] = useState(null);
    useDocumentTitle('사진 첨부 시연');
    useEffect(() => {
        let active = true;
        loadExamples().then(files => { if (active) setSamples(files); }, () => { if (active) setSamples([]); });
        return () => { active = false; };
    }, []);
    return <div style={{ maxWidth: 600, marginInline: 'auto', padding: '24px 20px 80px' }}>
        <PageTitle level={1}>사진 첨부 시연</PageTitle>
        <PageDescription>사진 왼쪽은 크게 보기, 오른쪽은 삭제예요. 길게 누른 뒤 끌면 순서를 바꿀 수 있어요.</PageDescription>
        {samples ? <AttachmentControls samples={samples} /> : <p role="status">예시 사진을 준비하고 있어요.</p>}
    </div>;
}
