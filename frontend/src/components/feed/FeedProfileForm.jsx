import { useLayoutEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { Form } from 'antd';
import { Button } from '../common';
import { ModalActionGroup } from '../common/ModalActions';
import { useEditorDialog } from '../common/editorDialogContext';
import useSaveFeedProfile from '../../hooks/useSaveFeedProfile';
import { profileEditVersion } from '../../utils/assistantEditVersion';
import FeedProfileFields from './FeedProfileFields';
import { assertCurrentSession, currentSession } from '../../api/sessionScope';

export default function FeedProfileForm({ open, profile, onClose, onSaved, guard }) {
    const [form] = Form.useForm();
    const initialized = useRef(false);
    const expectedVersion = useRef(null);
    const submitLock = useRef(false);
    const legacyVisibility = Boolean(profile?.publicId && !profile.visibility);
    useLayoutEffect(() => {
        if (!open) { initialized.current = false; return; }
        if (initialized.current) return;
        initialized.current = true;
        expectedVersion.current = profileEditVersion(profile);
        form.setFieldsValue({ nickname: profile?.nickname || '', bio: profile?.bio || '',
            visibility: legacyVisibility ? undefined : profile?.visibility || 'PRIVATE' });
    }, [open, profile, form, legacyVisibility]);
    const save = useSaveFeedProfile(onSaved, guard);
    const close = () => { if (!save.isPending && !submitLock.current) onClose(); };
    const submit = async () => {
        if (save.isPending || submitLock.current) return;
        submitLock.current = true;
        const session = currentSession().epoch;
        try {
            const values = await form.validateFields();
            assertCurrentSession(session);
            await save.mutateAsync({ ...values, session, expectedVersion: expectedVersion.current });
        }
        catch { /* 입력 오류는 해당 필드에서 안내하고 계정이 바뀌면 저장하지 않는다. */ }
        finally { submitLock.current = false; }
    };
    useEditorDialog({ title: profile ? '프로필 수정' : '프로필 만들기', onClose: close, scrollResetKey: 'profile', width: 520,
        footer: <ModalActionGroup><Button variant="outline" size="sm" onClick={close} disabled={save.isPending}>닫기</Button>
            <Button size="sm" onClick={submit} loading={save.isPending}>
                {profile ? '저장' : '저장하고 작성하기'}</Button></ModalActionGroup> });
    return <>
        <p className="reserve-feed-note">게시물과 댓글에 사용할 공개 닉네임을 정해주세요.</p>
        <Form form={form} layout="vertical" disabled={save.isPending}>
            <FeedProfileFields legacyVisibility={legacyVisibility} />
        </Form>
    </>;
}
FeedProfileForm.propTypes = { open: PropTypes.bool.isRequired, profile: PropTypes.object,
    onClose: PropTypes.func.isRequired, onSaved: PropTypes.func.isRequired, guard: PropTypes.object };
