import { Fragment, type MouseEventHandler, type ReactNode } from 'react';
import { ArrowRightOutlined } from '../../components/common/icons';
import TextLink from '../../components/common/TextLink';
import PageContainer from '../../components/common/PageContainer';
import { PageTitle, PageDescription } from '../../components/common/PageTypography';
import { GUIDE_PAGES, guideStyles, type GuideGroup } from './GuidePageMetadata';
import { guideLinks, type GuideLink } from './guideLinks';
import guideSections from './guideSections.json';

export function GuideParagraph({ children }: { children: ReactNode }) {
    return <p style={guideStyles.paragraph}>{children}</p>;
}

type MessagesAction = { onMessagesLinkClick?: MouseEventHandler<HTMLAnchorElement> };

export function GuideLinks({ links, onMessagesLinkClick }: { links: GuideLink[] } & MessagesAction) {
    if (!links.length) return null;
    return <div style={guideStyles.links}>
        {links.map(link => <TextLink key={link.to} to={link.to} style={guideStyles.link}
            onClick={link.to === '/messages' ? onMessagesLinkClick : undefined}>
            {link.label}<ArrowRightOutlined aria-hidden="true" />
        </TextLink>)}
    </div>;
}
export type GuideProps = { group: GuideGroup; storeNews?: ReactNode };

// 정적 본문에는 세션이나 가게 설정을 읽는 훅을 연결하지 않아요.
export default function GuideArticle({ group, storeNews, onMessagesLinkClick }: GuideProps & MessagesAction) {
    const pathname = `/guide/${group}` as const;
    const guide = GUIDE_PAGES[pathname];
    const links: Record<string, GuideLink[]> = guideLinks[group];
    const sections: Record<string, { paragraphs: string[]; steps?: string[] }> = guideSections[group];
    return <PageContainer size="md" paddingTop="60px">
        <header style={guideStyles.header}>
            <PageTitle level={1} style={guideStyles.title}>{guide.title}</PageTitle>
            <PageDescription style={guideStyles.description}>{guide.description}</PageDescription>
        </header>
        <nav aria-label="이용안내" style={guideStyles.navigation}>
            {Object.entries(GUIDE_PAGES).map(([path, page]) => <TextLink key={path} to={path}
                aria-current={path === pathname ? 'page' : undefined}
                style={guideStyles.navigationItem}>
                {page.title}
            </TextLink>)}
        </nav>
        {guide.sections.map(section => <section key={section.id} id={section.id} tabIndex={-1} style={guideStyles.section}>
            <h2 style={guideStyles.sectionTitle}>{section.title}</h2>
            <div style={guideStyles.body}>
                {sections[section.id].paragraphs.map((text, index) => <Fragment key={text}>
                    <GuideParagraph>{text}</GuideParagraph>
                    {index === 0 && sections[section.id].steps && <ol style={{ paddingLeft: 24, margin: '0 0 12px' }}>
                        {sections[section.id].steps?.map(step => <li key={step}>{step}</li>)}
                    </ol>}
                </Fragment>)}
                <GuideLinks links={links[section.id]} onMessagesLinkClick={onMessagesLinkClick} />
                {group === 'business' && section.id === 'promotion' && storeNews}
            </div>
        </section>)}
    </PageContainer>;
}
