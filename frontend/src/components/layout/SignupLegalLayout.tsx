import { Suspense, useState } from 'react';
import PropTypes from 'prop-types';
import { Outlet, useLocation } from 'react-router-dom';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import RouteLoadingSkeleton from './RouteLoadingSkeleton';

function SignupDocumentTitle({ social }: { social?: boolean }) {
    useDocumentTitle(social ? '서비스 이용 동의' : '회원가입');
    return null;
}
SignupDocumentTitle.propTypes = { social: PropTypes.bool };

/** 약관을 보는 동안 가입 폼과 인증 증거를 메모리에만 유지해요. */
export default function SignupLegalLayout({ signup, socialAgreement }: { signup: React.ReactNode; socialAgreement: React.ReactNode }) {
    const { pathname } = useLocation();
    const path = pathname.replace(/\/+$/, '');
    const currentForm = path === '/signup' || path === '/signup/social' ? path : null;
    const [retainedForm, setRetainedForm] = useState(currentForm);
    if (currentForm && retainedForm !== currentForm) setRetainedForm(currentForm);
    const form = currentForm || retainedForm;

    return <>
        {currentForm && <SignupDocumentTitle social={currentForm === '/signup/social'} />}
        {form && <div hidden={!currentForm} inert={!currentForm || undefined} aria-hidden={!currentForm || undefined}>
            {form === '/signup/social' ? socialAgreement : signup}
        </div>}
        {/* 문서가 처음 로드될 때 가입 폼의 인증 증거까지 정리하지 않도록 경계를 나눠요. */}
        <Suspense fallback={<RouteLoadingSkeleton />}>
            <Outlet />
        </Suspense>
    </>;
}
SignupLegalLayout.propTypes = { signup: PropTypes.node.isRequired, socialAgreement: PropTypes.node.isRequired };
