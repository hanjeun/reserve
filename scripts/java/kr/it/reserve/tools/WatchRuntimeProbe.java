package kr.it.reserve.tools;

import jdk.jfr.Enabled;
import jdk.jfr.Event;
import jdk.jfr.FlightRecorder;
import jdk.jfr.Label;
import jdk.jfr.Name;
import jdk.jfr.Recording;
import jdk.jfr.StackTrace;
import jdk.jfr.Timespan;

import com.sun.management.OperatingSystemMXBean;
import com.sun.management.ThreadMXBean;
import java.lang.management.ManagementFactory;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.LongAdder;

/** JDK 21·25에서 같은 합성 입력과 조회 동시성 한도로 비교해요. 운영 처리량을 측정하지 않아요. */
public final class WatchRuntimeProbe {
    private static final int READS = 96;
    private static final int LIMIT = 8;
    private static final int NOW = 18 * 60;
    private static final int UNTIL = NOW + 60;
    private static final int DEADLINE = NOW + 10;
    private static final int GUESTS = 2;
    private static final String EVENT = "kr.it.reserve.WatchRuntimeBatch";
    private static final List<Slot> SLOTS = List.of(
            new Slot(UNTIL, true, 5), new Slot(NOW + 45, true, 2), new Slot(NOW, true, 3),
            new Slot(NOW + 5, true, 1), new Slot(NOW + 10, false, 3), new Slot(NOW + 15, true, 2));

    private record Slot(int minute, boolean available, int remaining) {}

    private static int firstAvailable(int guests, int deposit) {
        if (deposit != 0 || guests < 1 || guests > 20) return -1;
        int earliest = UNTIL;
        for (var slot : SLOTS) {
            if (slot.available() && slot.remaining() >= guests && slot.minute() > NOW && slot.minute() < earliest) {
                earliest = slot.minute();
            }
        }
        return earliest == UNTIL ? -1 : earliest;
    }

    private enum State { WAITING, SUBMITTING, CONFIRMED, CHECK_RESULT, STOPPED, EXPIRED }

    private static final class Watch {
        private State state = State.WAITING;

        synchronized boolean claim(int minute, int now, int deposit) {
            if (state != State.WAITING) return false;
            if (now >= DEADLINE) state = State.EXPIRED;
            else if (deposit != 0) state = State.STOPPED;
            else if (minute > now && minute < UNTIL) state = State.SUBMITTING;
            return state == State.SUBMITTING;
        }

        synchronized void finish(boolean verified) {
            if (state == State.SUBMITTING) state = verified ? State.CONFIRMED : State.CHECK_RESULT;
        }
    }

    @Name(EVENT)
    @Label("Synthetic watch batch")
    @StackTrace(false)
    @Enabled(false)
    static final class Batch extends Event {
        boolean virtual;
        int reads;
        int peakReads;
        int claims;
        @Timespan(Timespan.NANOSECONDS) long elapsed;
        @Timespan(Timespan.NANOSECONDS) long meanCompletion;
    }

    private static Batch measure(boolean virtual) throws Exception {
        var watch = new Watch();
        var calls = new AtomicInteger();
        var active = new AtomicInteger();
        var peak = new AtomicInteger();
        var completed = new LongAdder();
        var completion = new LongAdder();
        var capacity = new Semaphore(LIMIT, true);
        var wave = new CountDownLatch(LIMIT);
        var sample = new Batch();
        sample.virtual = virtual;
        try (ExecutorService pool = virtual ? Executors.newVirtualThreadPerTaskExecutor() : Executors.newFixedThreadPool(LIMIT)) {
            long start = System.nanoTime();
            Callable<Void> read = () -> {
                require(Thread.currentThread().isVirtual() == virtual);
                capacity.acquire();
                int chosen;
                try {
                    peak.accumulateAndGet(active.incrementAndGet(), Math::max);
                    wave.countDown();
                    require(wave.await(30, TimeUnit.SECONDS));
                    // 조회 대기는 승인 잠금 밖에서만 모의해요.
                    Thread.sleep(2);
                    chosen = firstAvailable(GUESTS, 0);
                } finally {
                    active.decrementAndGet();
                    capacity.release();
                }
                require(chosen == NOW + 15);
                if (watch.claim(chosen, NOW, 0)) {
                    calls.incrementAndGet();
                    watch.finish(true);
                }
                completed.increment();
                completion.add(System.nanoTime() - start);
                return null;
            };
            for (var result : pool.invokeAll(Collections.nCopies(READS, read))) result.get();
            sample.elapsed = System.nanoTime() - start;
        }
        sample.reads = completed.intValue();
        sample.peakReads = peak.get();
        sample.claims = calls.get();
        require(sample.reads == READS && sample.peakReads == LIMIT && active.get() == 0);
        require(sample.claims == 1 && watch.state == State.CONFIRMED);
        sample.meanCompletion = completion.sum() / sample.reads;
        return sample;
    }

    private static void verifyGuards() {
        require(firstAvailable(0, 0) == -1 && firstAvailable(21, 0) == -1 && firstAvailable(GUESTS, 1) == -1);
        require(firstAvailable(4, 0) == -1);
        int slot = firstAvailable(GUESTS, 0);
        var expired = new Watch();
        require(!expired.claim(slot, DEADLINE, 0) && expired.state == State.EXPIRED);
        var paid = new Watch();
        require(!paid.claim(slot, NOW, 1) && !paid.claim(slot, NOW, 0) && paid.state == State.STOPPED);
        var uncertain = new Watch();
        require(uncertain.claim(slot, NOW, 0) && !uncertain.claim(slot, NOW, 0));
        uncertain.finish(false);
        require(!uncertain.claim(slot, NOW, 0) && uncertain.state == State.CHECK_RESULT);
    }

    private static void require(boolean condition) {
        if (!condition) throw new IllegalStateException("Synthetic watch contract failed");
    }

    // 실행 JAR의 중첩 클래스만 열어요. Spring 시작·설정 파일 로드·저장소 연결은 하지 않아요.
    private static ClassLoader applicationClasses() throws Exception {
        Class.forName("org.springframework.boot.loader.net.protocol.Handlers").getMethod("register").invoke(null);
        Object loader = Class.forName("org.springframework.boot.loader.launch.JarLauncher").getConstructor().newInstance();
        var launcher = loader.getClass().getSuperclass();
        var urls = launcher.getDeclaredMethod("getClassPathUrls");
        var create = launcher.getDeclaredMethod("createClassLoader", Collection.class);
        urls.setAccessible(true);
        create.setAccessible(true);
        return (ClassLoader) create.invoke(loader, urls.invoke(loader));
    }

    private record Scenario(String name, int clients, int warmup, int requests, Callable<Boolean> request) {}

    private static Scenario login(ClassLoader app, Object mapper) throws Exception {
        var encoder = app.loadClass("org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder")
                .getConstructor().newInstance();
        var matches = encoder.getClass().getMethod("matches", CharSequence.class, String.class);
        var raw = UUID.randomUUID().toString();
        var hash = encoder.getClass().getMethod("encode", CharSequence.class).invoke(encoder, raw);
        var input = mapper.getClass().getMethod("writeValueAsBytes", Object.class)
                .invoke(mapper, Map.of("email", " WATCH@EXAMPLE.INVALID ", "password", raw));
        var read = mapper.getClass().getMethod("readValue", byte[].class, Class.class);
        // 실제 로그인 경로의 JSON 읽기와 성공 대조만 재현해요. 회원·세션·토큰은 만들지 않아요.
        return new Scenario("login", 2, 12, 64, () -> {
            var request = (Map<?, ?>) read.invoke(mapper, input, Map.class);
            return "watch@example.invalid".equals(request.get("email").toString().trim().toLowerCase(Locale.ROOT))
                    && Boolean.TRUE.equals(matches.invoke(encoder, request.get("password"), hash));
        });
    }

    private static Object repository(Class<?> type, String query, Object result, boolean delayed) {
        return Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[]{type}, (proxy, method, args) -> {
            if (!method.getName().equals(query) || !Long.valueOf(1L).equals(args[0])) {
                throw new IllegalStateException("Unexpected repository call");
            }
            if (delayed) Thread.sleep(2);
            return result;
        });
    }

    private static Scenario slots(ClassLoader app, Object mapper, boolean delayed) throws Exception {
        String root = "kr.it.reserve.";
        var storeType = app.loadClass(root + "store.entity.Store");
        var store = storeType.getConstructor().newInstance();
        storeType.getMethod("setId", Long.class).invoke(store, 1L);
        storeType.getMethod("setMaxCapacityPerSlot", Integer.class).invoke(store, 8);
        storeType.getMethod("setReservationSlotMinutes", Integer.class).invoke(store, 15);
        storeType.getMethod("setOpenTime", LocalTime.class).invoke(store, LocalTime.of(9, 0));
        storeType.getMethod("setCloseTime", LocalTime.class).invoke(store, LocalTime.of(21, 0));
        storeType.getMethod("setBreakStartTime", LocalTime.class).invoke(store, LocalTime.of(13, 0));
        storeType.getMethod("setBreakEndTime", LocalTime.class).invoke(store, LocalTime.of(14, 0));
        var rows = new ArrayList<Object[]>();
        var expected = new ArrayList<Object>();
        var slot = app.loadClass(root + "reservation.dto.SlotAvailabilityResponse")
                .getConstructor(String.class, boolean.class, Integer.class);
        // 휴게 시간, 집계행 누락, 만석과 정원 초과를 서로 다른 구간에 둬요.
        for (int i = 0; i < 48; i++) {
            LocalTime time = LocalTime.of(9, 0).plusMinutes(i * 15L);
            int guests = i % 11;
            if (guests != 0) rows.add(new Object[]{time, (long) guests});
            if (time.getHour() != 13) expected.add(slot.newInstance(time.toString(), guests < 8, Math.max(8 - guests, 0)));
        }
        var storeRepo = app.loadClass(root + "store.repository.StoreRepository");
        var reservationRepo = app.loadClass(root + "reservation.repository.ReservationRepository");
        var type = app.loadClass(root + "reservation.service.ReservationAvailability");
        var constructor = type.getDeclaredConstructor(reservationRepo, storeRepo, app.loadClass(root + "global.holiday.HolidayService"));
        constructor.setAccessible(true);
        var availability = constructor.newInstance(
                repository(reservationRepo, "sumActiveGuestsGroupedByTime", rows, delayed),
                repository(storeRepo, "findById", Optional.of(store), delayed), null);
        Method query = type.getDeclaredMethod("getAvailability", Long.class, LocalDate.class, Long.class);
        query.setAccessible(true);
        var day = LocalDate.now(ZoneId.of("Asia/Seoul")).plusDays(2);
        Method write = mapper.getClass().getMethod("writeValueAsBytes", Object.class);
        var reference = (byte[]) write.invoke(mapper, expected);
        var permits = new Semaphore(LIMIT, true);
        return new Scenario(delayed ? "slotsWait" : "slots", 24, delayed ? 256 : 8192, delayed ? 1536 : 32768, () -> {
            Object result;
            // 두 조회가 같은 연결을 점유해요. 직렬화는 반환 후에 비교해요.
            permits.acquire();
            try {
                result = query.invoke(availability, 1L, day, null);
            } finally {
                permits.release();
            }
            return Arrays.equals(reference, (byte[]) write.invoke(mapper, result));
        });
    }

    // 한 요청이 끝날 때만 다음 요청을 제출해 두 방식의 미완료 요청 수를 같게 유지해요.
    private static long run(ExecutorService pool, Scenario scenario, long[] latency, boolean virtual) throws Exception {
        var results = new ExecutorCompletionService<Long>(pool);
        long peak = 0;
        for (int i = 0; i < latency.length + scenario.clients; i++) {
            if (i >= scenario.clients) {
                var result = results.poll(30, TimeUnit.SECONDS);
                require(result != null);
                latency[i - scenario.clients] = result.get();
                if ((i % 64) == 0 || i == latency.length + scenario.clients - 1) {
                    peak = Math.max(peak, ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed());
                }
            }
            if (i < latency.length) {
                long submitted = System.nanoTime();
                results.submit(() -> {
                    require(Thread.currentThread().isVirtual() == virtual && scenario.request.call());
                    return System.nanoTime() - submitted;
                });
            }
        }
        return peak;
    }

    private static long collections() {
        return ManagementFactory.getGarbageCollectorMXBeans().stream().mapToLong(gc -> gc.getCollectionCount()).sum();
    }

    // 합성 대기의 해상도는 DB 응답 시간과 분리해서 확인해요.
    private static void timers() throws Exception {
        for (boolean virtual : new boolean[]{false, true, true, false}) {
            try (var pool = virtual ? Executors.newVirtualThreadPerTaskExecutor() : Executors.newSingleThreadExecutor()) {
                long[] delay = pool.submit(() -> {
                    long[] elapsed = new long[64];
                    for (int i = -8; i < elapsed.length; i++) {
                        long start = System.nanoTime();
                        Thread.sleep(2);
                        if (i >= 0) elapsed[i] = System.nanoTime() - start;
                    }
                    return elapsed;
                }).get();
                Arrays.sort(delay);
                System.out.printf(Locale.ROOT, "timer jdk=%d mode=%s requestedMs=2 p50Ms=%.3f p95Ms=%.3f%n",
                        Runtime.version().feature(), virtual ? "virtual" : "platform", delay[31] / 1e6, delay[60] / 1e6);
            }
        }
    }

    private static void compare(boolean virtual) throws Exception {
        ClassLoader app = applicationClasses();
        Thread.currentThread().setContextClassLoader(app);
        Object mapper = app.loadClass("com.fasterxml.jackson.databind.ObjectMapper").getConstructor().newInstance();
        var os = ManagementFactory.getPlatformMXBean(OperatingSystemMXBean.class);
        var threads = ManagementFactory.getPlatformMXBean(ThreadMXBean.class);
        require(threads.isThreadAllocatedMemoryEnabled() && threads.getTotalThreadAllocatedBytes() >= 0 && os.getProcessCpuTime() >= 0);
        for (Scenario scenario : List.of(login(app, mapper), slots(app, mapper, false), slots(app, mapper, true))) {
            try (var pool = virtual ? Executors.newVirtualThreadPerTaskExecutor() : Executors.newFixedThreadPool(scenario.clients)) {
                run(pool, scenario, new long[scenario.warmup], virtual);
                long[] latency = new long[scenario.requests];
                long gc = collections();
                long allocated = threads.getTotalThreadAllocatedBytes();
                long cpu = os.getProcessCpuTime();
                long start = System.nanoTime();
                long peak = run(pool, scenario, latency, virtual);
                long elapsed = System.nanoTime() - start;
                cpu = os.getProcessCpuTime() - cpu;
                allocated = threads.getTotalThreadAllocatedBytes() - allocated;
                gc = collections() - gc;
                Arrays.sort(latency);
                int n = latency.length;
                require(latency[0] > 0 && allocated > 0 && cpu > 0 && elapsed > 0);
                System.out.printf(Locale.ROOT,
                        "sample %s %d %d %d %d %.3f %.4f %.4f %.2f %.2f %.2f %d%n",
                        scenario.name, Runtime.version().feature(), scenario.clients, scenario.warmup, n,
                        n * 1e9 / elapsed, latency[(n - 1) / 2] / 1e6, latency[(int) Math.ceil(n * .95) - 1] / 1e6,
                        cpu / (n * 1e3), allocated / (n * 1024.0), peak / 1048576.0, gc);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        verifyGuards();
        if (!FlightRecorder.isAvailable() || !FlightRecorder.getFlightRecorder().getRecordings().isEmpty()) {
            throw new IllegalStateException("An isolated JFR runtime is required");
        }
        try (var recording = new Recording()) {
            recording.setToDisk(false);
            recording.setDumpOnExit(false);
            recording.enable(Batch.class).withoutThreshold().withoutStackTrace();
            recording.start();
            require(!recording.isToDisk() && !recording.getDumpOnExit() && recording.getDestination() == null);
            if (args.length > 0) {
                if (args.length == 1 && "timers".equals(args[0])) {
                    timers();
                    recording.stop();
                    return;
                }
                require(args.length == 1 && ("platform".equals(args[0]) || "virtual".equals(args[0])));
                boolean virtual = "virtual".equals(args[0]);
                var check = measure(virtual);
                require(check.shouldCommit());
                check.commit();
                compare(virtual);
                recording.stop();
                return;
            }
            measure(false);
            measure(true);
            // 메모리 전용 JFR은 스트림으로 다시 읽을 수 없어 발행한 배치 집계만 출력해요.
            for (boolean virtual : new boolean[]{false, true, true, false}) {
                var sample = measure(virtual);
                require(sample.shouldCommit());
                sample.commit();
                System.out.printf(Locale.ROOT,
                        "jdk=%d mode=%s reads=%d peak=%d claims=%d elapsedMs=%.2f meanCompletionMs=%.2f jfr=memory%n",
                        Runtime.version().feature(), virtual ? "virtual" : "platform", sample.reads, sample.peakReads,
                        sample.claims, sample.elapsed / 1_000_000.0, sample.meanCompletion / 1_000_000.0);
            }
            recording.stop();
        }
    }
}
