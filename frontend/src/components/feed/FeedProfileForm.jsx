import { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Form } from 'antd';
import { Button } from '../common';
import { ModalActionGroup } from '../common/ModalActions';
import { useEditorDialog } from '../common/editorDialogContext';
import useSaveFeedProfile from '../../hooks/useSaveFeedProfile';
import { profileEditVersion } from '../../utils/assistantEditVersion';
import { profileChanged, profileFields } from '../../utils/feedProfileDraft';
import FeedProfileFields from './FeedProfileFields';
import { assertCurrentSession, currentSession } from '../../api/sessionScope';

export default function FeedProfileForm({ open, profile, onClose, onSaved, guard }) {
    const [form] = Form.useForm();
    const [snapshot, setSnapshot] = useState({ open, profile });
    const current = snapshot.open === open ? snapshot : { open, profile };
    if (snapshot !== current) setSnapshot(current);
    const savedProfile = current.profile;
    const baseline = profileFields(savedProfile);
    const submitLock = useRef(false);
    const legacyVisibility = Boolean(savedProfile?.publicId && !savedProfile.visibility);
    useLayoutEffect(() => {
        if (open) form.setFieldsValue(profileFields(savedProfile));
    }, [open, savedProfile, form]);
    const save = useSaveFeedProfile(data => {
        setSnapshot({ open, profile: data });
        onSaved(data);
    }, guard);
    const close = () => { if (!save.isPending && !submitLock.current) onClose(); };
    const submit = async () => {
        if (!open || save.isPending || submitLock.current) return;
        submitLock.current = true;
        const session = currentSession().epoch;
        try {
            const values = await form.validateFields();
            assertCurrentSession(session);
            if (!profileChanged(baseline, values)) return;
            await save.mutateAsync({ ...values, session, expectedVersion: profileEditVersion(savedProfile) });
        }
        catch { /* 입력 오류는 해당 필드에서 안내하고 계정이 바뀌면 저장하지 않는다. */ }
        finally { submitLock.current = false; }
    };
    useEditorDialog({ title: profile ? '프로필 수정' : '프로필 만들기', onClose: close, scrollResetKey: 'profile', width: 520,
        footer: <ModalActionGroup><Button variant="outline" size="sm" onClick={close} disabled={save.isPending}>닫기</Button>
            <Button size="sm" onClick={submit} loading={save.isPending}
                disabled={!open || save.isPending || !current.changed}>
                {profile ? '저장' : '저장하고 작성하기'}</Button></ModalActionGroup> });
    return <>
        <p className="reserve-feed-note">게시물과 댓글에 사용할 공개 닉네임을 정해주세요.</p>
        <Form form={form} layout="vertical" disabled={save.isPending}
            onValuesChange={(_, values) => {
                const changed = profileChanged(baseline, values);
                if (changed !== current.changed) setSnapshot({ ...current, changed });
            }}>
            <FeedProfileFields legacyVisibility={legacyVisibility} />
        </Form>
    </>;
}
FeedProfileForm.propTypes = { open: PropTypes.bool.isRequired, profile: PropTypes.object,
    onClose: PropTypes.func.isRequired, onSaved: PropTypes.func.isRequired, guard: PropTypes.object };
