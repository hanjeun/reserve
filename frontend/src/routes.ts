import { route, type RouteConfig } from '@react-router/dev/routes';

// 기존 BrowserRouter의 경로 중 예약 도우미가 사용하는 경로만 타입으로 검증해요.
export default [
    route('my-reservations', 'pages/reservation/MyReservations.jsx'),
    route('store/:id', 'pages/store/StoreDetail.jsx'),
] satisfies RouteConfig;
