import type { ComponentType, ReactNode } from 'react';
import Bone from '../common/Bone';
import IconToolSkeleton from '../common/IconToolSkeleton';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';
import PageContainer from '../common/PageContainer';
import { SkeletonPageTitle } from '../common/PageTypography';
import { SegmentedControlSkeleton } from '../layout/routeSkeletonParts';

const FOLDERS = [{ value: 'received', label: '받은 메일' }, { value: 'sent', label: '보낸 메일' }] as const;
export type MailFolder = typeof FOLDERS[number]['value'];
type FolderControl = {
    options: typeof FOLDERS;
    value: MailFolder;
    onChange: (folder: MailFolder) => void;
    block: boolean;
    'aria-label': string;
};
type FolderRow = { folder?: string; children?: ReactNode } & (
    { control: ComponentType<FolderControl>; onChange: FolderControl['onChange'] }
    | { control?: undefined; onChange?: never }
);
type SkeletonProps = { inquiries?: boolean; folder?: string };

export function MailFolderRow({ control: Control, folder, onChange, children }: FolderRow) {
    const value = folder === 'sent' ? 'sent' : 'received';
    return <div className="reserve-mail-folder-row">
        {Control ? <Control options={FOLDERS} value={value} onChange={onChange} block={false} aria-label="메일함 분류" />
            : <SegmentedControlSkeleton options={FOLDERS} value={value} block={false} />}
        <div className="reserve-mail-compose-tools">
            {children || <><IconToolSkeleton /><Bone width={104} height={40} borderRadius={20} /></>}
        </div>
    </div>;
}

export function MailRowsSkeleton() {
    return <div aria-hidden="true">
        {[0, 1, 2, 3].map(key => <div key={key} className="reserve-mail-row-skeleton">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Bone width="45%" height={13} /><Bone width={44} height={11} />
            </div>
            <Bone width="65%" height={13} style={{ marginTop: 6 }} />
            <Bone width="80%" height={11} style={{ marginTop: 6 }} />
        </div>)}
    </div>;
}

export function MailPanelsSkeleton() {
    return <div className="reserve-mail-panels" aria-hidden="true">
        <div className="reserve-mail-list-panel"><MailRowsSkeleton /></div>
        <div className="reserve-mail-detail-panel">
            <div className="reserve-mail-empty-detail"><Bone width={48} height={48} /><Bone width="45%" height={14} /></div>
        </div>
    </div>;
}

export default function MailboxSkeleton({ inquiries, folder }: SkeletonProps) {
    return <>
        {inquiries ? <FilterToolbarSkeleton search={{}} /> : <div className="reserve-mail-toolbar" aria-hidden="true">
            <MailFolderRow folder={folder} />
            <FilterToolbarSkeleton search={{}} style={{ marginBottom: 0 }} />
        </div>}
        <MailPanelsSkeleton />
    </>;
}

// 관리자 청크가 도착하기 전에도 도구와 목록은 같은 위치에서 시작해요.
export function PendingMailbox({ inquiries, folder }: SkeletonProps) {
    return <PageContainer size="xl" paddingTop="32px" className="reserve-workspace">
        <header className="reserve-workspace-heading">
            <SkeletonPageTitle level={1} style={{ margin: 0 }}>
                <span className="reserve-workspace-heading-label"><span className="reserve-workspace-heading-icon" />
                    <span>{inquiries ? '문의 관리' : '메일함'}</span>
                </span>
            </SkeletonPageTitle>
        </header>
        <div className="reserve-mail-pending"><MailboxSkeleton inquiries={inquiries} folder={folder} /></div>
    </PageContainer>;
}
