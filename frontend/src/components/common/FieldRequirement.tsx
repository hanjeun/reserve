import PropTypes from 'prop-types';

export default function FieldRequirement({ required = false }: { required?: boolean }) {
    return <span className="reserve-field-requirement" data-required={required || undefined}>
        {required ? '필수' : '선택'}
    </span>;
}

FieldRequirement.propTypes = { required: PropTypes.bool };
