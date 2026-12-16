import appiumConfig, {defineConfig, ignorePatterns} from '@appium/oxc-config/oxlint';

export default defineConfig({
  extends: [appiumConfig],
  ignorePatterns,
  overrides: [
    {
      files: ['scripts/**/*.{js,mjs}'],
      rules: {'no-console': 'off'},
    },
  ],
});
