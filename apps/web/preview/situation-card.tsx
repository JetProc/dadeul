import { createRoot } from 'react-dom/client';
import { SituationCardPresets } from '../src/features/situation-card/SituationCardPresets';
import '../src/fonts.css';
import '../src/index.css';

const root = document.querySelector('#root');
if (root) createRoot(root).render(<SituationCardPresets />);
