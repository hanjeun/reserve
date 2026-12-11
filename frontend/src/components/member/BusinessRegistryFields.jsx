import { useId, useRef, useState } from 'react';
import { Form } from 'antd';
import { useQuery } from '@tanstack/react-query';
import Button from '../common/Button';
import FormInput from '../common/FormInput';
import UnderlinedTextButton from '../common/UnderlinedTextButton';
import { currentSession, isCurrentSession } from '../../api/sessionScope';
import { businessService } from '../../services';

const CHECK_TEXT = {
    MATCHED: '국세청 등록 정보가 일치하고 영업 중이에요.',
    NOT_MATCHED: '국세청 정보와 일치하지 않아요. 등록증에 적힌 상호명과 대표자명, 개업일을 확인해주세요.',
    NOT_FOUND: '국세청에서 등록 정보를 확인하지 못했어요. 서류로 신청할 수 있어요.',
    SUSPENDED: '국세청에 휴업 상태로 등록되어 있어요.',
    CLOSED: '국세청에 폐업 상태로 등록되어 있어요.',
};
const RETRY_TEXT = '공공데이터를 확인하기 어려워요. 직접 입력하고 서류로 신청할 수 있어요.';

export default function BusinessRegistryFields({ form, onSelect }) {
    const sectionId = useId();
    const businessName = (Form.useWatch('businessName', form) ?? '').trim();
    const businessNumber = ((Form.useWatch('businessNumber', form) ?? '') + '').replace(/[- ]/g, '');
    const { data: capabilities } = useQuery({
        queryKey: ['business-verification', 'registry', currentSession().epoch],
        queryFn: ({ signal }) => businessService.registryCapabilities(signal),
        staleTime: 60_000,
        retry: false,
    });
    const [panel, setPanel] = useState(null);
    const [province, setProvince] = useState('');
    const [representative, setRepresentative] = useState('');
    const [openingDate, setOpeningDate] = useState('');
    const [pending, setPending] = useState(null);
    const [search, setSearch] = useState(null);
    const [check, setCheck] = useState(null);
    const inFlight = useRef(false);

    const searchKey = JSON.stringify([businessName, province.trim()]);
    const checkKey = JSON.stringify([businessName, businessNumber, openingDate, representative.trim()]);
    const searchResult = search?.key === searchKey ? search : null;
    const checkResult = check?.key === checkKey ? check : null;

    if (!capabilities?.search && !capabilities?.check) return null;

    const selectPanel = next => setPanel(current => current === next ? null : next);
    const query = async (kind, data, key, handleResponse) => {
        if (inFlight.current) return;
        inFlight.current = true;
        const session = currentSession();
        const request = kind === 'search' ? businessService.searchRegistry : businessService.checkRegistry;
        setPending(kind);
        try {
            const result = await request(data, session.signal);
            if (isCurrentSession(session.epoch)) handleResponse({ key, result });
        } catch {
            if (isCurrentSession(session.epoch)) handleResponse({ key, error: RETRY_TEXT });
        } finally {
            inFlight.current = false;
            if (isCurrentSession(session.epoch)) setPending(null);
        }
    };
    const searchRegistry = () => query('search', { name: businessName, province: province.trim() }, searchKey, setSearch);
    const checkRegistry = () => query('check', {
        businessName, businessNumber, openingDate, representativeName: representative.trim(),
    }, checkKey, setCheck);
    const selectCandidate = candidate => {
        onSelect(candidate);
        setSearch(null);
        setPanel(null);
    };

    return <div className="reserve-business-registry">
        <div className="reserve-business-registry-actions">
            {capabilities.search && <UnderlinedTextButton onClick={() => selectPanel('search')}
                aria-expanded={panel === 'search'} aria-controls={sectionId + '-search'}>상호 찾기</UnderlinedTextButton>}
            {capabilities.check && <UnderlinedTextButton onClick={() => selectPanel('check')}
                aria-expanded={panel === 'check'} aria-controls={sectionId + '-check'}>국세청 등록정보 확인</UnderlinedTextButton>}
        </div>

        {panel === 'search' && <section id={sectionId + '-search'} className="reserve-business-registry-panel" aria-label="상호 찾기">
            <p>상호명으로 통신판매 신고 사업자를 찾아요. 일반 사업자는 직접 입력할 수 있어요.</p>
            <Form.Item label="검색 시도 (선택)" htmlFor={sectionId + '-province'}>
                <FormInput id={sectionId + '-province'} value={province} onChange={event => setProvince(event.target.value)}
                    maxLength={30} placeholder="예시 서울특별시" />
            </Form.Item>
            <Button variant="secondary" onClick={searchRegistry} loading={pending === 'search'}
                disabled={businessName.length < 2 || pending != null}>상호 검색</Button>
            {searchResult?.error && <p role="status">{searchResult.error}</p>}
            {searchResult?.result?.length === 0 && <p role="status">검색 결과가 없어요. 상호명과 사업자 등록번호를 직접 입력해주세요.</p>}
            {searchResult?.result?.length > 0 && <ul className="reserve-business-registry-results" aria-label="사업자 검색 결과">
                {searchResult.result.map(candidate => <li key={candidate.businessNumber}>
                    <UnderlinedTextButton onClick={() => selectCandidate(candidate)}>
                        {candidate.businessName}{candidate.region ? ' · ' + candidate.region : ''} · 번호 끝 {candidate.businessNumber.slice(-4)}자리
                    </UnderlinedTextButton>
                </li>)}
            </ul>}
        </section>}

        {panel === 'check' && <section id={sectionId + '-check'} className="reserve-business-registry-panel" aria-label="국세청 등록정보 확인">
            <p>상호명·사업자 등록번호·개업일·대표자명을 국세청에 보내고 등록 정보를 대조해요.</p>
            <Form.Item label="대표자명" htmlFor={sectionId + '-representative'}>
                <FormInput id={sectionId + '-representative'} value={representative} maxLength={60} autoComplete="off"
                    onChange={event => setRepresentative(event.target.value)} />
            </Form.Item>
            <Form.Item label="개업일" htmlFor={sectionId + '-opening'}>
                <FormInput id={sectionId + '-opening'} type="date" value={openingDate}
                    onChange={event => setOpeningDate(event.target.value)} />
            </Form.Item>
            <Button variant="secondary" onClick={checkRegistry} loading={pending === 'check'}
                disabled={!businessName || !/^[0-9]{10}$/.test(businessNumber) || !representative.trim() || !openingDate || pending != null}>
                등록정보 확인
            </Button>
            {checkResult && <p role="status">{checkResult.error ?? CHECK_TEXT[checkResult.result] ?? RETRY_TEXT}</p>}
        </section>}
    </div>;
}
