// Breaks that only change what is printed are not run in the mutation audit's backup area: each costs
// about half a minute there and none can lose a recipe. Stryker reports them as ignored.
type Path = {
  isCallExpression(): boolean;
  isVariableDeclarator(): boolean;
  isFunctionDeclaration(): boolean;
  node: { id?: { name?: string }; callee?: { object?: { name?: string } } };
};

export const strykerPlugins = [{
  kind: 'Ignore',
  name: 'printing',
  value: {
    shouldIgnore(path: Path) {
      if (path.isCallExpression() && path.node.callee?.object?.name === 'console') return 'only prints';
      if (path.isVariableDeclarator() && path.node.id?.name === 'USAGE') return 'only prints';
      // Its counts go into the line a restore prints, and nowhere else.
      if (path.isFunctionDeclaration() && path.node.id?.name === 'countByCollection') return 'only prints';
      return undefined;
    },
  },
}];
