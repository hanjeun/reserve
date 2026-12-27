import PropTypes from 'prop-types';
import Bone from '../common/Bone';
import Card from '../common/Card';
import LoadingStatus from '../common/LoadingStatus';
import { field, radius } from '../../styles/tokens';

export default function ReviewEditorSkeleton({ editing = false }: { editing?: boolean }) {
    return <LoadingStatus className="reserve-review-editor" aria-busy="true"
        aria-label={editing ? '리뷰 수정 정보를 불러오는 중' : '리뷰 작성 정보를 불러오는 중'}>
        <Card aria-hidden="true" style={{ borderRadius: radius.xl }} actions={[
            <Bone key="cancel" width={48} height={16} style={{ margin: '12px auto' }} />,
            <Bone key="save" width={editing ? 48 : 72} height={16} style={{ margin: '12px auto' }} />,
        ]}>
            <Card.Body>
                <div className="reserve-review-header">
                    <div className="reserve-review-author">
                        <Bone width={36} height={36} borderRadius="50%" />
                        <div><Bone width={72} height={16} /><Bone width={94} height={14} style={{ marginTop: 6 }} /></div>
                    </div>
                    <Bone width="24%" height={14} />
                </div>
                <div className="reserve-review-editor-fields">
                    <Bone height={field.height} borderRadius={field.radius} />
                    <Bone height={96} borderRadius={field.radius} />
                    <Bone width="64%" height={14} />
                    <Bone width={102} height={102} borderRadius={field.radius} />
                </div>
            </Card.Body>
        </Card>
    </LoadingStatus>;
}

ReviewEditorSkeleton.propTypes = { editing: PropTypes.bool };
