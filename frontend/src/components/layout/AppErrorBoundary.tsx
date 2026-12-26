import { createContext, useContext, useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import * as Sentry from '@sentry/react';
import { useLocation, useNavigate } from 'react-router-dom';
// Filled 아이콘은 이미 첫 번들에 있다(메시지 토스트). Outlined 를 새로 넣으면 번들 예산을 넘는다.
import { ExclamationCircleFilled } from '../common/icons';
import Button from '../common/Button';
import PageStatus from '../common/PageStatus';
import { isChunkLoadError, reloadOnceForPageError } from '../../utils/chunkReload';
import useOnlineStatus from '../../hooks/useOnlineStatus';

type FallbackProps = { error: unknown; resetError: () => void };
type RetryHandler = (retrying: boolean) => void;
type BoundaryProps = React.PropsWithChildren<{
    name: 'app' | 'route';
    fallback: (props: FallbackProps) => React.ReactElement | null;
}>;

const RetryContext = createContext<RetryHandler | null>(null);

/*
 * 라우트 오류는 콘텐츠에 한정해 셸을 유지하고 앱 셸 오류는 바깥 경계에서 처리한다. React.lazy의 청크 오류는 새로고침으로 복구한다.
 */
function ErrorFallback({ error, resetError, goHome, fullPage = false }: FallbackProps & { goHome: () => void; fullPage?: boolean }) {
    const chunkError = isChunkLoadError(error);
    const startRetry = useContext(RetryContext);
    const online = useOnlineStatus();
    const needsReload = chunkError || !startRetry;
    useEffect(() => {
        if (needsReload && online) reloadOnceForPageError();
    }, [needsReload, online]);
    const retry = () => {
        startRetry!(true);
        resetError();
    };
    return (
        <PageStatus
            role="alert"
            className={`reserve-error-fallback${fullPage ? ' reserve-error-fallback--app' : ''}`}
            icon={<ExclamationCircleFilled />}
            illustration={chunkError ? 'retry' : 'unknown-error'}
            title={chunkError ? '화면을 불러오지 못했어요' : '문제가 생겼어요'}
            description={needsReload
                ? '화면을 다시 불러와 주세요.'
                : '일시적인 오류로 화면을 표시하지 못했어요.'}
            actions={<>
                {needsReload
                    ? <Button variant="primary" size="md" onClick={() => window.location.reload()}>새로고침</Button>
                    : <Button variant="primary" size="md" onClick={retry}>다시 시도</Button>}
                <Button variant="secondary" size="md" onClick={goHome}>홈으로</Button>
            </>}
        />
    );
}

function RouteErrorFallback({ error, resetError }: FallbackProps) {
    const { pathname, search, hash } = useLocation();
    const navigate = useNavigate();
    const address = pathname + search + hash;
    // 정상 이동에는 기존 화면을 유지하고 오류가 난 주소를 벗어날 때만 경계를 풀어요.
    const [failedAddress] = useState(address);
    useEffect(() => {
        if (address !== failedAddress) resetError();
    }, [address, failedAddress, resetError]);
    if (address !== failedAddress) return null;

    const goHome = () => {
        navigate('/');
        resetError();
    };
    return <ErrorFallback error={error} resetError={resetError} goHome={goHome} />;
}

// 셸이 무너진 상태라 라우터·스토어에 기대지 않는다. 홈으로는 문서를 새로 불러온다.
const AppErrorFallback = ({ error, resetError }: FallbackProps) => (
    <ErrorFallback error={error} resetError={resetError} goHome={() => window.location.assign('/')} fullPage />
);

const tagBoundary = (name: BoundaryProps['name']) => (scope: Sentry.Scope) => { scope.setTag('error_boundary', name); };

// 자식이 실제로 다시 그려져야 다음 오류를 새 시도로 처리해요.
function RetryComplete({ onCommit }: { onCommit: RetryHandler }) {
    useEffect(() => { onCommit(false); }, [onCommit]);
    return null;
}
RetryComplete.propTypes = { onCommit: PropTypes.func.isRequired };

function RecoverableBoundary({ children, name, fallback }: BoundaryProps) {
    const [retrying, setRetrying] = useState(false);
    // 주소가 바뀌어 경계를 해제할 때만 일시적으로 null을 반환한다.
    return (
        <RetryContext.Provider value={retrying ? null : setRetrying}>
            <Sentry.ErrorBoundary beforeCapture={tagBoundary(name)} fallback={fallback as (props: FallbackProps) => React.ReactElement}>
                {children}
                {retrying && <RetryComplete onCommit={setRetrying} />}
            </Sentry.ErrorBoundary>
        </RetryContext.Provider>
    );
}
RecoverableBoundary.propTypes = { children: PropTypes.node, name: PropTypes.string.isRequired, fallback: PropTypes.func.isRequired };

export function RouteErrorBoundary({ children }: React.PropsWithChildren) {
    return <RecoverableBoundary name="route" fallback={RouteErrorFallback}>{children}</RecoverableBoundary>;
}
RouteErrorBoundary.propTypes = { children: PropTypes.node };

export function AppErrorBoundary({ children }: React.PropsWithChildren) {
    return <RecoverableBoundary name="app" fallback={AppErrorFallback}>{children}</RecoverableBoundary>;
}
AppErrorBoundary.propTypes = { children: PropTypes.node };
