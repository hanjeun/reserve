import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'
import './index.css'
import App from './App.jsx'
import { preloadInitialPage } from './components/layout/publicPageLoader'
import { markStartup } from './utils/startupTiming'
import { clearLegacyLocationQuery } from './utils/locationQuery'
import { initTheme } from './hooks/useTheme'
import { installChunkReloadHandler } from './utils/chunkReload'
import { scheduleSessionReplay } from './utils/sessionReplay'
import { expirePendingEmail } from './utils/pendingEmail'
import { telemetryPrivacy, tracePropagationTargets } from './utils/telemetryPrivacy'

// React 렌더보다 먼저 <html>에 디자인 설정을 반영한다.
// 렌더 이후에 하면 라이트로 한 번 그려졌다가 다크로 바뀌는 번쩍임(FOUC)이 생긴다.
markStartup('entry')
clearLegacyLocationQuery()
window.addEventListener('popstate', clearLegacyLocationQuery)
initTheme()

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  enabled: import.meta.env.PROD,
  // SDK 11의 기본 수집 범위가 넓어져, 기존 개인정보 비수집 설정을 명시한다.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
  },
  attachStacktrace: false,
  transport: options => telemetryPrivacy.guardTransport(Sentry.makeFetchTransport({
    ...options, fetchOptions: { ...options.fetchOptions, referrerPolicy: 'no-referrer' },
  })),
  traceLifecycle: 'static',
  beforeSend: telemetryPrivacy.beforeSend,
  beforeSendTransaction: telemetryPrivacy.beforeSend,
  beforeBreadcrumb: telemetryPrivacy.beforeBreadcrumb,
  integrations: [
    Sentry.browserTracingIntegration({ webVitals: { softNavigations: false, bfcacheNavigations: false } }),
    Sentry.browserSessionIntegration({ lifecycle: 'route' }),
    telemetryPrivacy.integration,
  ],
  tracesSampleRate: 0.1,
  tracePropagationTargets,
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1,
})

// 이전 탭에서 라우트 청크를 읽지 못하면 한 번만 새로고침해요.
installChunkReloadHandler()
expirePendingEmail()

// 공개 경로 코드만 먼저 받아요. 화면 마운트와 조회는 인증 복구 뒤에 진행해요.
preloadInitialPage(window.location.pathname)
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

const cancelReplay = scheduleSessionReplay()
const hot = import.meta.hot
hot?.dispose(cancelReplay)
hot?.dispose(() => window.removeEventListener('popstate', clearLegacyLocationQuery))
