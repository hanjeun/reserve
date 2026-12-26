import type { Preview } from '@storybook/react-vite';
import '../src/index.css';

document.documentElement.lang = 'ko';

const preview: Preview = {
    parameters: {
        layout: 'centered',
        a11y: { test: 'error' },
    },
};
export default preview;
