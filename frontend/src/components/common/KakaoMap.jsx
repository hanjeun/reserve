import React, { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { EnvironmentOutlined } from './icons';
import { colors, fontSize, radius } from '../../styles/tokens';
import { createStoreOverlayContent } from './kakaoMapOverlay';
import { loadKakaoMapsSdk } from './kakaoMapsLoader';
import { kakaoAddressLink, markerPoint, resolveKakaoMarker } from './kakaoMapLocation';
import { Bone } from './Skeletons';
import DataState from './DataState';
import useReducedMotion from '../../hooks/useReducedMotion';

/**
 * 카카오맵 컴포넌트
 * - IntersectionObserver로 뷰포트 진입 시에만 초기화 (Lazy Load)
 * - 좌표 있으면 바로, 없으면 주소 Geocoding (저장된 좌표 없는 기존 가게 폴백)
 */
const KakaoMap = ({ latitude, longitude, address, zipCode, storeName, height = 240 }) => {
    const containerRef = useRef(null);
    const mapRef       = useRef(null);
    const mapInstance  = useRef(null);
    const reducedMotion = useReducedMotion();
    const motionRef = useRef(reducedMotion);
    useEffect(() => { motionRef.current = reducedMotion; }, [reducedMotion]);
    const [visible, setVisible] = useState(() => typeof IntersectionObserver !== 'function');
    const [result, setResult] = useState(null);
    const [loadAttempt, setLoadAttempt] = useState(0);
    const request = useMemo(() => ({
        address: address?.trim(), saved: markerPoint(latitude, longitude), zipCode, storeName, loadAttempt,
    }), [latitude, longitude, address, zipCode, storeName, loadAttempt]);
    const mapStatus = result?.request === request ? result.status : 'loading';
    const kakaoMapUrl = kakaoAddressLink(request.address);
    const hasLocation = Boolean(request.address || latitude || longitude);

    // 뷰포트 진입 시에만 지도 초기화 (IntersectionObserver)
    useEffect(() => {
        if (visible || !hasLocation) return undefined;
        const el = containerRef.current;
        if (!el) return undefined;
        const observer = new IntersectionObserver(
            ([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } },
            { threshold: 0.1 }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [visible, hasLocation]);

    useEffect(() => {
        const container = mapRef.current;
        if (!visible || !container) return undefined;
        const { address, saved, zipCode, storeName } = request;
        let cancelled = false;
        let mapObject = null;
        let mapDecoration = null;
        let layoutTimer;

        const initMap = (kakao, lat, lng) => {
            if (cancelled || mapRef.current !== container) return;
            container.replaceChildren();
            const center = new kakao.maps.LatLng(lat, lng);
            const map = new kakao.maps.Map(container, {
                center,
                level: 4,
                draggable: true,
                scrollwheel: true,
            });

            if (storeName) {
                const content = createStoreOverlayContent(storeName, () => {
                    if (cancelled) return;
                    const position = map.getCenter();
                    if (map.getLevel() === 4 && Math.abs(position.getLat() - lat) < 1e-8
                        && Math.abs(position.getLng() - lng) < 1e-8) return;
                    map.jump(center, 4, { animate: !motionRef.current });
                });
                mapDecoration = new kakao.maps.CustomOverlay({
                    map, position: center, content, xAnchor: 0.5, yAnchor: 1,
                });
                mapDecoration.setMap(map);
            } else {
                mapDecoration = new kakao.maps.Marker({ position: center, map });
                mapDecoration.setMap(map);
            }

            mapObject = map;
            mapInstance.current = map;
            setResult({ request, status: 'ready' });
            layoutTimer = globalThis.setTimeout(() => {
                if (!cancelled) {
                    const position = map.getCenter();
                    map.relayout();
                    map.setCenter(position);
                }
            }, 100);
        };

        loadKakaoMapsSdk().then(kakao => {
            if (cancelled) return;
            if (saved) {
                initMap(kakao, saved.lat, saved.lng);
            } else if (address) {
                const geocoder = new kakao.maps.services.Geocoder();
                geocoder.addressSearch(address, (rows, status) => {
                    if (cancelled) return;
                    const point = status === kakao.maps.services.Status.OK && resolveKakaoMarker(rows, address, zipCode);
                    if (point) {
                        initMap(kakao, point.lat, point.lng);
                    } else {
                        setResult({ request, status: 'error' });
                    }
                });
            } else {
                setResult({ request, status: 'error' });
            }
        }).catch(() => {
            if (!cancelled) setResult({ request, status: 'error' });
        });

        return () => {
            cancelled = true;
            globalThis.clearTimeout(layoutTimer);
            mapDecoration?.setMap(null);
            container.replaceChildren();
            if (mapInstance.current === mapObject) mapInstance.current = null;
        };
    }, [visible, request]);

    if (!hasLocation) return null;

    return (
        <div ref={containerRef} className="reserve-kakao-map" style={{ position: 'relative', borderRadius: radius.lg, overflow: 'hidden' }}>
            <div
                ref={mapRef}
                style={{ width: '100%', height, background: colors.gray[100] }}
            />
            {mapStatus !== 'ready' && mapStatus !== 'error' && (
                <Bone
                    pageLoading={false}
                    width="100%"
                    height={height}
                    borderRadius={0}
                    style={{ position: 'absolute', inset: 0 }}
                />
            )}
            {mapStatus === 'error' && (
                <DataState state="error" title="지도를 불러오지 못했어요."
                    onRetry={() => setLoadAttempt(attempt => attempt + 1)}
                    style={{ position: 'absolute', inset: 0, minHeight: height, background: colors.gray[50] }} />
            )}
            {kakaoMapUrl && (
                <a
                    className="reserve-kakao-map-link"
                    href={kakaoMapUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                        position: 'absolute', bottom: 10, right: 10,
                        display: 'inline-flex', alignItems: 'center', gap: 4,
                        background: colors.background.paper,
                        border: `1px solid ${colors.border.default}`,
                        borderRadius: radius.md,
                        padding: '5px 10px',
                        fontSize: fontSize.xs,
                        color: colors.text.primary,
                        textDecoration: 'none',
                        boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
                        zIndex: 10,
                    }}
                >
                    <EnvironmentOutlined aria-hidden="true" style={{ color: colors.primary.main }} />
                    카카오맵으로 보기
                </a>
            )}
        </div>
    );
};

KakaoMap.propTypes = {
    latitude: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    longitude: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
    address: PropTypes.string,
    zipCode: PropTypes.string,
    storeName: PropTypes.string,
    height: PropTypes.number,
};

export default KakaoMap;
