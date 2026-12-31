/**
 * 작성·제출 모달의 너비·제목·필드 간격과 취소·제출 액션을 관리한다.
 * 하단 액션은 공용 ModalActions에 맡겨 같은 역할의 모달 버튼과 모양을 맞춘다.
 * 테이블·카드 안의 작은 텍스트 액션과는 역할을 구분한다.
 */
import React, { useEffect, useId, useRef } from 'react';
import PropTypes from 'prop-types';
import { Typography } from 'antd';
import ResponsiveModal from './ResponsiveModal';
import ModalActions from './ModalActions';
import FormInput from './FormInput';
import FormSelect from './FormSelect';
import FormTextArea from './FormTextArea';
import { fontSize } from '../../styles/tokens';
import useWorkspaceDraftGuard from '../../hooks/useWorkspaceDraftGuard';

const { Text } = Typography;

const FIELD_CONTROLS = [FormInput, FormSelect, FormTextArea];

/** @param {{ label?: React.ReactNode, children?: React.ReactNode, error?: string }} props */
export const FormField = ({ label, children, error }) => {
    const fieldId = useId();
    const errorId = `${fieldId}-error`;
    // 복합 입력과 직접 지정한 이름은 유지하고 단일 입력에만 라벨과 오류를 연결한다.
    const control = React.isValidElement(children) && FIELD_CONTROLS.includes(children.type) ? children : null;
    const props = control?.props;
    const attachLabel = control && typeof label === 'string' && label && !props['aria-label'] && !props['aria-labelledby'];
    const inputId = props?.id ?? fieldId;
    const input = control && (attachLabel || error) ? React.cloneElement(control, {
        ...(attachLabel && { id: inputId }),
        ...(error && {
            'aria-invalid': props['aria-invalid'] ?? true,
            'aria-describedby': [props['aria-describedby'], errorId].filter(Boolean).join(' '),
        }),
    }) : children;
    return <div>
        {label && <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            {attachLabel ? <label htmlFor={inputId}>{label}</label> : label}
        </Text>}
        {input}
        {error && <span id={errorId} className="reserve-field-error" role="alert">{error}</span>}
    </div>;
};

FormField.propTypes = {
    label: PropTypes.node,
    children: PropTypes.node,
    error: PropTypes.string,
};

/**
 * @param {{
 *   title?: React.ReactNode, open?: boolean, onClose?: () => void, afterClose?: () => void,
 *   onCancelAction?: () => void, onSubmit?: () => void, submitting?: boolean, actionBusy?: boolean,
 *   submitText?: string, cancelText?: string, submitDisabled?: boolean, width?: number, footer?: React.ReactNode,
 *   extraAction?: React.ReactNode, rootClassName?: string, mobileSize?: 'content' | 'tall' | 'form',
 *   mobileSheet?: boolean, transitionName?: string, scrollResetKey?: string | number,
 *   navigationDirty?: boolean, navigationAllowUnload?: boolean, onSaveDraft?: () => Promise<void>,
 *   draftSaving?: boolean, children?: React.ReactNode
 * }} props
 */
const FormModal = ({
    title,
    open,
    onClose,
    afterClose,
    onCancelAction,
    onSubmit,
    submitting = false,
    actionBusy = false,
    submitText = '보내기',
    cancelText = '취소',
    submitDisabled = false,
    width = 520,
    footer,
    extraAction,
    rootClassName,
    mobileSize = 'form',
    mobileSheet = true,
    transitionName,
    scrollResetKey,
    navigationDirty = false,
    navigationAllowUnload = false,
    onSaveDraft,
    draftSaving = false,
    children,
}) => {
    const contentRef = useRef(null);
    const busy = submitting || actionBusy || draftSaving;
    const requestClose = useWorkspaceDraftGuard({ dirty: open && navigationDirty, busy: open && busy,
        allowUnload: navigationAllowUnload, onDiscard: onClose, onSave: onSaveDraft });
    const close = () => requestClose(() => onClose?.(), { intent: 'close' });

    /*
     * 단계가 바뀌면 공용 본문 스크롤만 되돌리고 모달 key를 바꾸지 않아 닫힘 모션을 유지한다.
     */
    useEffect(() => {
        if (!open) return;
        const modalBody = contentRef.current?.closest('.ant-modal-body');
        if (modalBody) modalBody.scrollTop = 0;
    }, [open, scrollResetKey]);

    return (
        <ResponsiveModal
            title={<Text style={{ fontSize: fontSize.base, fontWeight: 700 }}>{title}</Text>}
            open={open}
            onCancel={close}
            afterClose={afterClose}
            rootClassName={rootClassName}
            mobileSize={mobileSize}
            mobileSheet={mobileSheet}
            transitionName={transitionName}
            /*
             * 입력·파괴적 확인 모달은 바깥 클릭으로 입력을 잃지 않게 한다.
             */
            mask={{ closable: false }}
            footer={
                footer !== undefined ? footer : (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
                        <ModalActions onCancel={onCancelAction && onCancelAction !== onClose ? onCancelAction : close} onConfirm={onSubmit}
                            cancelText={cancelText} confirmText={submitText}
                            loading={submitting} disabled={submitDisabled || actionBusy || draftSaving}
                            cancelDisabled={busy} extraAction={extraAction} />
                    </div>
                )
            }
            width={width}
            centered
        >
            <div ref={contentRef} inert={draftSaving || undefined} style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 8 }}>
                {children}
            </div>
        </ResponsiveModal>
    );
};

FormModal.propTypes = {
    title: PropTypes.node,
    open: PropTypes.bool,
    onClose: PropTypes.func,
    /** 닫힘 애니메이션 뒤 조건부 부모가 폼을 제거할 때 사용한다. */
    afterClose: PropTypes.func,
    /** 닫기 X와 별개인 footer 보조 동작. 다단계 폼의 이전 버튼 등에 사용한다. */
    onCancelAction: PropTypes.func,
    onSubmit: PropTypes.func,
    submitting: PropTypes.bool,
    actionBusy: PropTypes.bool,
    submitText: PropTypes.string,
    cancelText: PropTypes.string,
    submitDisabled: PropTypes.bool,
    width: PropTypes.number,
    footer: PropTypes.node,
    rootClassName: PropTypes.string,
    mobileSize: PropTypes.oneOf(['content', 'tall', 'form']),
    mobileSheet: PropTypes.bool,
    transitionName: PropTypes.string,
    /** 값이 바뀌면 재사용 중인 모달 본문의 scrollTop을 0으로 되돌린다. */
    scrollResetKey: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    children: PropTypes.node,
    navigationDirty: PropTypes.bool,
    navigationAllowUnload: PropTypes.bool,
    onSaveDraft: PropTypes.func,
    draftSaving: PropTypes.bool,
    extraAction: PropTypes.node,
};

export default FormModal;
