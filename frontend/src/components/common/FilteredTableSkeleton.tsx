import PropTypes from 'prop-types';
import FilterToolbarSkeleton from './FilterToolbarSkeleton';
import AdminTableSkeleton from './AdminTableSkeleton';

export default function FilteredTableSkeleton({ search = false }: { search?: boolean }) {
    return <>
        <FilterToolbarSkeleton selects={[{ key: 'filter' }]} search={search ? {} : undefined} />
        <AdminTableSkeleton />
    </>;
}
FilteredTableSkeleton.propTypes = { search: PropTypes.bool };
