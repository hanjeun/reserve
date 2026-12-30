import { useCallback, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PropTypes from 'prop-types';
import {
    AutoScrollActivator, DndContext, KeyboardSensor, MouseSensor, TouchSensor,
    DragOverlay, closestCenter, pointerWithin, rectIntersection, useDndContext, useDroppable, useSensor, useSensors,
} from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import useReducedMotion from '../../hooks/useReducedMotion';
import { PHOTO_SORT_HOLD_MS, PHOTO_TOUCH_SLOP } from '../../utils/photoPreview';
import { approachingTrash, attractPhoto, insideTrash } from '../../utils/photoTrash';
import { DeleteOutlined } from './icons';

const photoTrash = 'discard-photo';

const horizontal = transform => ({ ...transform, y: 0 });
const isPhotoStrip = element => element.matches('.reserve-picture-upload .ant-upload-list-picture-card, .reserve-chat-attachments');
const modifiers = [({ transform, draggingNodeRect, scrollableAncestors, scrollableAncestorRects, activatorEvent, active }) => {
    if (activatorEvent?.type === 'touchstart' && active?.data.current?.onDiscard) return transform;
    const strip = scrollableAncestorRects[scrollableAncestors.findIndex(isPhotoStrip)];
    if (!strip || !draggingNodeRect) return horizontal(transform);
    // 끄는 사진이 넘친 만큼 다시 자동 스크롤되어 줄 너비가 계속 커지는 것을 막는다.
    const minX = strip.left - draggingNodeRect.left;
    const maxX = strip.right - draggingNodeRect.right;
    return horizontal({ ...transform, x: Math.max(minX, Math.min(maxX, transform.x)) });
}];
const selectPhoto = grid => args => {
    const trash = args.droppableRects.get(photoTrash);
    if (trash && args.pointerCoordinates && insideTrash(args.pointerCoordinates, trash)) return [{ id: photoTrash }];
    const photos = { ...args, droppableContainers: args.droppableContainers.filter(item => item.id !== photoTrash) };
    const pointed = pointerWithin(photos);
    if (pointed.length) return pointed;
    // 휴지통을 빗나간 사진은 다른 칸으로 보내지 않는다.
    if (trash?.height && args.pointerCoordinates?.y >= trash.top - 48) return [];
    return grid && args.pointerCoordinates ? rectIntersection(photos) : closestCenter(photos);
};
const photoCollision = selectPhoto(false);
const gridCollision = selectPhoto(true);
const autoScroll = {
    activator: AutoScrollActivator.DraggableRect,
    canScroll: element => isPhotoStrip(element) && element.scrollWidth > element.clientWidth,
    layoutShiftCompensation: { x: true, y: false },
};

export function SortablePhotoItem({ id, children, disabled, className, grid = false, onDiscard, touchOnly = false }) {
    const reducedMotion = useReducedMotion();
    const releasePoint = useRef(null);
    const dragPoint = useRef(null);
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
        id, data: { onDiscard, releasePoint, dragPoint }, disabled: { draggable: disabled, droppable: disabled },
        attributes: { role: 'group', roleDescription: '순서를 바꿀 수 있는 사진' },
    });
    const setRefs = useCallback(node => {
        setNodeRef(node);
        setActivatorNodeRef(node);
    }, [setNodeRef, setActivatorNodeRef]);
    const startSort = listener => event => {
        if (!event.target.closest('.ant-upload-list-item-actions')) listener?.(event);
    };
    return <div ref={setRefs} className={['reserve-sortable-upload-item', isDragging && 'is-dragging', className].filter(Boolean).join(' ')}
        style={{ transform: CSS.Translate.toString(transform && (grid ? transform : horizontal(transform))), transition: reducedMotion ? undefined : transition }}
        {...(!disabled && !touchOnly && attributes)} data-discovery-swipe-ignore="true"
        onMouseDown={event => { if (!touchOnly && event.button === 0) startSort(listeners?.onMouseDown)(event); }}
        onTouchStart={event => {
            releasePoint.current = null;
            dragPoint.current = null;
            startSort(listeners?.onTouchStart)(event);
        }}
        onTouchMoveCapture={event => {
            const touch = event.touches[0];
            if (touch) dragPoint.current = { x: touch.clientX, y: touch.clientY };
        }}
        onTouchEndCapture={event => {
            const touch = event.changedTouches[0];
            if (touch && !event.touches.length) releasePoint.current = { x: touch.clientX, y: touch.clientY };
        }}
        onContextMenu={grid || onDiscard ? event => {
            if (event.currentTarget.querySelector('[data-input-modality="touch"]')) event.preventDefault();
        } : undefined}
        onKeyDown={event => { if (!touchOnly && event.target === event.currentTarget) listeners?.onKeyDown?.(event); }}
        onDragStart={event => event.preventDefault()}>
        {typeof children === 'function' ? children(isDragging) : children}
    </div>;
}
SortablePhotoItem.propTypes = {
    id: PropTypes.string.isRequired, children: PropTypes.oneOfType([PropTypes.node, PropTypes.func]).isRequired,
    disabled: PropTypes.bool, className: PropTypes.string, grid: PropTypes.bool, onDiscard: PropTypes.func, touchOnly: PropTypes.bool,
};

function PhotoOverlay({ visible, children }) {
    const reducedMotion = useReducedMotion();
    const { droppableRects } = useDndContext();
    const { setNodeRef, isOver } = useDroppable({ id: photoTrash, disabled: !visible });
    const target = visible && droppableRects.get(photoTrash);
    return <>
        <div className="reserve-photo-trash" data-open={visible} aria-hidden="true">
            <div ref={setNodeRef} className="reserve-photo-trash-target" data-over={isOver}>
                <span><DeleteOutlined aria-hidden="true" /></span>
            </div>
        </div>
        <DragOverlay zIndex={1211} dropAnimation={null} transition={reducedMotion ? 'none' : undefined}
            modifiers={target && !reducedMotion ? [attractPhoto(target)] : undefined}>
            {children && <div className="reserve-photo-drag-preview" data-over={isOver} aria-hidden="true" data-sentry-block>{children}</div>}
        </DragOverlay>
    </>;
}
PhotoOverlay.propTypes = { visible: PropTypes.bool.isRequired, children: PropTypes.node };

export default function SortablePhotoList({ ids, children, onMove, disabled = false, grid = false, renderPreview, revision }) {
    const id = useId();
    const [drag, setDrag] = useState(null);
    const showTrash = Boolean(drag?.discard && !disabled && drag.revision === revision && ids.includes(drag.id));
    const gridScroll = showTrash ? {
        canScroll: () => !approachingTrash(drag.point?.current, window.innerWidth, window.innerHeight),
    } : true;
    const sensors = useSensors(
        useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: PHOTO_SORT_HOLD_MS, tolerance: PHOTO_TOUCH_SLOP } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    return <DndContext id={id} sensors={sensors} collisionDetection={grid ? gridCollision : photoCollision}
        modifiers={grid ? undefined : modifiers} autoScroll={grid ? gridScroll : autoScroll}
        onDragStart={({ active, activatorEvent }) => setDrag({ id: active.id, revision,
            point: active.data.current?.dragPoint,
            src: activatorEvent.target?.closest?.('.reserve-sortable-upload-item')?.querySelector('.reserve-photo-upload-image')?.getAttribute('src'),
            discard: activatorEvent.type === 'touchstart' && Boolean(active.data.current?.onDiscard) })}
        onDragCancel={() => setDrag(null)}
        onDragEnd={({ active, over, delta }) => {
            setDrag(null);
            if (disabled || !over || active.id === over.id || !ids.includes(active.id)) return;
            if (over.id === photoTrash) {
                // 마지막 이동과 손을 뗀 위치가 다를 수 있다.
                const point = active.data.current?.releasePoint?.current;
                if (showTrash && point && insideTrash(point, over.rect) && Math.hypot(delta.x, delta.y) > PHOTO_TOUCH_SLOP) {
                    active.data.current.onDiscard?.(active.id);
                }
            } else if (ids.includes(over.id)) onMove?.(active.id, over.id);
        }}>
        <SortableContext items={ids} strategy={grid ? rectSortingStrategy : horizontalListSortingStrategy} disabled={disabled}>{children}</SortableContext>
        {(grid || showTrash) && createPortal(<PhotoOverlay visible={showTrash}>
            {drag && renderPreview?.(drag.id, drag.src)}
        </PhotoOverlay>, document.body)}
    </DndContext>;
}
SortablePhotoList.propTypes = {
    ids: PropTypes.arrayOf(PropTypes.string).isRequired, children: PropTypes.node.isRequired,
    onMove: PropTypes.func, disabled: PropTypes.bool,
    grid: PropTypes.bool, renderPreview: PropTypes.func, revision: PropTypes.string,
};
