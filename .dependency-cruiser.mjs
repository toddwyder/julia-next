// Guards the recipe app's place in the repo. Run it with `pnpm run guard:boundaries`.

export default {
  forbidden: [
    {
      name: 'no-non-package-json',
      severity: 'error',
      comment: 'Every imported npm package must be declared in package.json so Renovate tracks it.',
      from: {},
      to: {
        dependencyTypes: ['npm-no-pkg', 'npm-unknown'],
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    combinedDependencies: true,
  },
};
