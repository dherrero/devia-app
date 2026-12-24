import { setMainTranslate } from './main-text';
import { testTranslator } from './testing';

// Tests read the real Spanish file, the language their expectations are written in.
setMainTranslate(testTranslator('es').t);
