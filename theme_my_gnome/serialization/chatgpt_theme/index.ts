import type { ColorSchemeEntry } from '../../models/index.js';
import type { ColorMath } from '../../palette/index.js';

/** Colors and defaults for a ChatGPT desktop appearance variant. */
export function chatGptTheme(scheme: ColorSchemeEntry, accent: string, math: ColorMath) {
    const variant = scheme.dark ? 'dark' : 'light';
    const theme = {
        accent: math.normalize(accent),
        accentSource: 'custom',
        contrast: scheme.dark ? 60 : 45,
        fonts: { code: null, ui: null },
        ink: math.normalize(scheme.colors.text),
        opaqueWindows: false,
        semanticColors: scheme.dark
            ? { diffAdded: '#40c977', diffRemoved: '#fa423e', skill: '#ad7bf9' }
            : { diffAdded: '#00a240', diffRemoved: '#ba2623', skill: '#924ff7' },
        surface: math.normalize(scheme.colors.background),
    };
    return { theme, variant };
}
