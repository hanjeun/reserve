import { useParams } from 'react-router-dom';
import GuideArticle from '../src/pages/legal/GuideArticle';
import { GUIDE_PAGES } from '../src/pages/legal/GuidePageMetadata';
import { guideGroups } from './paths';

export default function PublicGuide() {
    const params = useParams<'group'>();
    const group = guideGroups.find(value => value === params.group);
    if (!group) throw new Response(null, { status: 404 });
    const guide = GUIDE_PAGES[`/guide/${group}`];
    return <>
        <title>{`${guide.title} | RESERVE`}</title>
        <meta name="description" content={guide.description} />
        <GuideArticle group={group} />
    </>;
}
