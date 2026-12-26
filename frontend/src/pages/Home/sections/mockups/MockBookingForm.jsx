import { useState } from 'react';
import { Flex } from 'antd';
import { CalendarOutlined, ClockCircleOutlined, PlusOutlined, MinusOutlined } from '../../../../components/common/icons';
import { colors, radius, fontWeight, fontSize } from '../../../../styles/tokens';
import { Button, FormTextArea } from '../../../../components/common';
import { mockInputBase, mockFormLabel, HOME_MOCKUP_WIDTH } from '../../Home.styles';

export default function MockBookingForm() {
    const [count, setCount] = useState(1);
    const [text, setText] = useState('');
    const pickerIcon = { color: colors.text.tertiary, fontSize: 14, flexShrink: 0 };

    return (
        <div style={{
            width: '100%', maxWidth: HOME_MOCKUP_WIDTH,
            background: colors.background.paper,
            borderRadius: radius['2xl'],
            padding: 'clamp(18px, 4vw, 28px) clamp(16px, 4vw, 24px)',
            boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
            border: `1px solid ${colors.border.light}`,
            boxSizing: 'border-box',
        }}>
            <div style={{ marginBottom: 16 }}>
                <span style={mockFormLabel}>예약 날짜</span>
                <div style={{ ...mockInputBase, justifyContent: 'space-between', cursor: 'not-allowed' }}>
                    <span style={{ color: colors.text.tertiary }}>날짜 선택</span>
                    <CalendarOutlined style={pickerIcon} />
                </div>
            </div>

            <div style={{ marginBottom: 16 }}>
                <span style={mockFormLabel}>예약 시간</span>
                <div style={{ ...mockInputBase, justifyContent: 'space-between', cursor: 'not-allowed' }}>
                    <span style={{ color: colors.text.tertiary }}>09:00 ~ 22:00</span>
                    <ClockCircleOutlined style={pickerIcon} />
                </div>
            </div>

            <div style={{ marginBottom: 16 }}>
                <span style={mockFormLabel}>인원 수</span>
                <div style={{ ...mockInputBase, justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: fontWeight.medium, fontSize: fontSize.base }}>{count}명</span>
                    <Flex gap={8}>
                        <button type="button" className="rsv-tap-btn reserve-guest-count-step" aria-label="인원 줄이기"
                            onClick={() => setCount(c => Math.max(1, c - 1))} disabled={count <= 1}>
                            <MinusOutlined style={{ fontSize: 12 }} />
                        </button>
                        <button type="button" className="rsv-tap-btn reserve-guest-count-step" aria-label="인원 늘리기"
                            onClick={() => setCount(c => c + 1)}>
                            <PlusOutlined style={{ fontSize: 12 }} />
                        </button>
                    </Flex>
                </div>
            </div>

            <div style={{ marginBottom: 20 }}>
                <label htmlFor="reserve-home-booking-request" style={mockFormLabel}>요청 사항</label>
                <div
                    style={{
                        position: 'relative',
                        background: colors.gray[50],
                        borderRadius: radius.lg,
                        overflow: 'hidden',
                    }}
                >
                    <FormTextArea
                        id="reserve-home-booking-request"
                        value={text}
                        onChange={e => setText(e.target.value)}
                        maxLength={200}
                        style={{
                            width: '100%',
                            height: 76,
                            background: 'transparent',
                            border: 'none',
                            resize: 'none',
                            padding: '10px 14px',
                            fontSize: '14px',
                            lineHeight: 1.6,
                            color: colors.text.primary,
                            boxSizing: 'border-box',
                            fontFamily: 'inherit',
                        }}
                        placeholder="요청 사항을 입력하세요."
                    />
                    <svg
                        style={{ position: 'absolute', bottom: 5, right: 5, opacity: 0.2, pointerEvents: 'none' }}
                        width="10" height="10" viewBox="0 0 10 10"
                    >
                        <path d="M9 1L1 9M9 5L5 9" stroke={colors.text.secondary} strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                </div>
            </div>

            <Button
                variant="primary"
                size="lg"
                block
                htmlType="button"
                style={{ borderRadius: radius.lg }}
            >
                예약 신청하기
            </Button>
        </div>
    );
}
