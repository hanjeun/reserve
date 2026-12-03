import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import IdentityBadges from './IdentityBadges';

describe('IdentityBadges', () => {
    it('uses the same circular check for a verified business and its store', () => {
        render(<>
            <IdentityBadges badges={{ verifiedBusiness: true, pro: true }} />
            <IdentityBadges verifiedStore />
        </>);
        expect(screen.getByRole('img', { name: '인증 사업자' }).querySelector('.anticon-check-circle')).toBeInTheDocument();
        expect(screen.getByRole('img', { name: '인증 사업자가 운영하는 가게' }).querySelector('.anticon-check-circle')).toBeInTheDocument();
        expect(screen.getByRole('img', { name: '프로' }).querySelector('.anticon-sparkle')).toBeInTheDocument();
    });

    it('shows Pro independently from the administrator role', () => {
        const { rerender } = render(<IdentityBadges badges={{ administrator: true }} />);
        expect(screen.getByRole('img', { name: '시스템 관리자' }).querySelector('.anticon-safety-certificate')).toBeInTheDocument();
        expect(screen.queryByRole('img', { name: '프로' })).toBeNull();

        rerender(<IdentityBadges badges={{ administrator: true, pro: true }} />);
        expect(screen.getByRole('img', { name: '시스템 관리자' })).toBeInTheDocument();
        expect(screen.getByRole('img', { name: '프로' })).toBeInTheDocument();

        rerender(<IdentityBadges badges={{ pro: true }} />);
        expect(screen.queryByRole('img', { name: '시스템 관리자' })).toBeNull();
        expect(screen.getByRole('img', { name: '프로' }).querySelector('.anticon-sparkle')).toBeInTheDocument();
    });

    it('renders no icon when the server returns no visible badges', () => {
        const { rerender } = render(<IdentityBadges badges={null} />);
        expect(screen.queryByRole('img')).toBeNull();
        rerender(<IdentityBadges badges={{ administrator: false, verifiedBusiness: false, pro: false }} />);
        expect(screen.queryByRole('img')).toBeNull();
    });
});
