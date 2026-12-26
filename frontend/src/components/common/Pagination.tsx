import PropTypes from 'prop-types';
import { Pagination as AntPagination, type PaginationProps } from 'antd';
import { renderPaginationItem } from './paginationItem';

// 기존 목록에서 사용하던 기본 크기 값도 그대로 전달해요.
type Props = Omit<PaginationProps, 'size'> & { size?: PaginationProps['size'] | 'default' };

export default function Pagination({ itemRender = renderPaginationItem, ...props }: Props) {
    return <AntPagination {...props as Omit<PaginationProps, 'itemRender'>} itemRender={itemRender} />;
}
Pagination.propTypes = { itemRender: PropTypes.func };
