import type { ReactElement } from 'react';
import {
  parseTheme,
  saveSettingsPatch,
  THEME_COLOR_OPTIONS,
  THEME_OPTIONS,
  type SettingsTabBaseProps,
} from './constants';
import { SelectRow, ToggleRow } from './GeneralSettingsFields';
import { SETTINGS_CARD_CLS, SETTINGS_SECTION_HEADER_CLS } from './settingsStyles';

export function GeneralSettingsTab(props: SettingsTabBaseProps): ReactElement {
  const { settings } = props;
  const colors = THEME_COLOR_OPTIONS.some(([v]) => v === settings.themeColor)
    ? THEME_COLOR_OPTIONS
    : [...THEME_COLOR_OPTIONS, [settings.themeColor, settings.themeColor] as const];
  return (
    <div className="space-y-5">
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Appearance</h3>
        <SelectRow
          label="Theme"
          description="Light, dark, or system preference."
          value={settings.theme}
          options={THEME_OPTIONS}
          onChange={(raw) => {
            const theme = parseTheme(raw);
            if (theme !== null) void saveSettingsPatch(props, { theme }, 'Theme saved.');
          }}
        />
        <SelectRow
          label="Accent color"
          description="Choose the accent for controls and navigation."
          value={settings.themeColor}
          options={colors}
          onChange={(themeColor) => {
            void saveSettingsPatch(props, { themeColor }, 'Accent saved.');
          }}
          bordered
        />
      </section>
      <section className={SETTINGS_CARD_CLS}>
        <h3 className={SETTINGS_SECTION_HEADER_CLS}>Startup</h3>
        <ToggleRow
          label="Skip startup splash screen"
          description="Go straight to the workspace without showing the daily welcome screen."
          checked={settings.skipSplashScreen}
          onChange={(e) => {
            void saveSettingsPatch(
              props,
              { skipSplashScreen: e.target.checked },
              'Startup preference saved.',
            );
          }}
        />
      </section>
    </div>
  );
}
