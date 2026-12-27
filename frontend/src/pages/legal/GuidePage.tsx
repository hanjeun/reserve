import useDocumentTitle from '../../hooks/useDocumentTitle';
import useMessagesEntry from '../../hooks/useMessagesEntry';
import useTermsAnchorScroll from './useTermsAnchorScroll';
import GuideArticle, { type GuideProps } from './GuideArticle';
import { GUIDE_PAGES } from './GuidePageMetadata';

export default function GuidePage(props: GuideProps) {
    const guide = GUIDE_PAGES[`/guide/${props.group}`];
    const { onMessagesLinkClick } = useMessagesEntry();
    useDocumentTitle(guide.title, guide.description);
    useTermsAnchorScroll(guide.sections.map(section => section.id));
    return <GuideArticle {...props} onMessagesLinkClick={onMessagesLinkClick} />;
}
