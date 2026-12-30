package kr.it.reserve.config;

import io.sentry.AsyncHttpTransportFactory;
import io.sentry.Breadcrumb;
import io.sentry.Hint;
import io.sentry.ISerializer;
import io.sentry.ITransportFactory;
import io.sentry.RequestDetails;
import io.sentry.SentryEnvelope;
import io.sentry.SentryEnvelopeItem;
import io.sentry.SentryOptions;
import io.sentry.transport.ITransport;
import io.sentry.transport.RateLimiter;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.StringWriter;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;

/** 이벤트 처리 이후 SDK가 추가한 추적 정보까지 검사한 다음 전송 큐에 넣는다. */
@Component
final class LocationSafeSentryTransport implements ITransportFactory {
    @Override
    public ITransport create(SentryOptions options, RequestDetails details) {
        return new Guard(new AsyncHttpTransportFactory().create(options, details), options.getSerializer());
    }

    record Guard(ITransport delegate, ISerializer serializer) implements ITransport {
        @Override
        public void send(SentryEnvelope envelope, Hint hint) throws IOException {
            var items = new ArrayList<SentryEnvelopeItem>();
            boolean changed = false;
            try {
                if (sensitive(envelope.getHeader())) return;
                for (var item : envelope.getItems()) {
                    switch (item.getHeader().getType()) {
                        case Event, Transaction, Session, CheckIn, Log, ClientReport, Span, TraceMetric,
                             UserFeedback, Feedback -> {
                            if (sensitive(item.getHeader())) return;
                            String body = decode(item);
                            if (body.isBlank()) return;
                            if (LocationLogFilter.sensitive(body)) {
                                if (!body.contains("\"breadcrumbs\"")) return;
                                item = withoutSensitiveBreadcrumbs(item);
                                if (item == null || sensitive(item.getHeader())) return;
                                String cleaned = decode(item);
                                if (cleaned.isBlank() || LocationLogFilter.sensitive(cleaned)) return;
                                changed = true;
                            }
                            items.add(item);
                        }
                        // 첨부파일 등 내부를 검사할 수 없는 자료는 전송하지 않는다.
                        default -> { return; }
                    }
                }
            } catch (Exception ignored) {
                // 직렬화 오류에 원문이 포함될 수 있다.
                return;
            }
            delegate.send(changed ? new SentryEnvelope(envelope.getHeader(), items) : envelope, hint);
        }

        private String decode(SentryEnvelopeItem item) throws Exception {
            // 잘못된 UTF-8을 대체 문자로 바꾸면 검사한 내용과 전송할 바이트가 달라져요.
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(item.getData())).toString();
        }

        private SentryEnvelopeItem withoutSensitiveBreadcrumbs(SentryEnvelopeItem item) throws Exception {
            // 이전 요청의 흔적만 제외하고 SDK로 길이와 본문을 다시 만든 뒤 전체를 재검사해요.
            var event = switch (item.getHeader().getType()) {
                case Event -> item.getEvent(serializer);
                case Transaction -> item.getTransaction(serializer);
                default -> null;
            };
            if (event == null || event.getBreadcrumbs() == null) return null;
            var kept = new ArrayList<Breadcrumb>();
            for (var crumb : event.getBreadcrumbs()) {
                if (!sensitive(crumb)) kept.add(crumb);
            }
            if (kept.size() == event.getBreadcrumbs().size()) return null;
            event.setBreadcrumbs(kept);
            return SentryEnvelopeItem.fromEvent(serializer, event);
        }

        private boolean sensitive(Object value) throws IOException {
            var text = new StringWriter();
            serializer.serialize(value, text);
            return LocationLogFilter.sensitive(text.toString());
        }

        @Override public boolean isHealthy() { return delegate.isHealthy(); }
        @Override public RateLimiter getRateLimiter() { return delegate.getRateLimiter(); }
        @Override public void flush(long timeoutMillis) { delegate.flush(timeoutMillis); }
        @Override public void close(boolean restarting) throws IOException { delegate.close(restarting); }
        @Override public void close() throws IOException { delegate.close(); }
    }
}
