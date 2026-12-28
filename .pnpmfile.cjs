// @prisma/client lists the Prisma CLI and TypeScript as peers. They are build tools, and would
// otherwise add about 300 MB to the production images.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === '@prisma/client') {
        for (const name of ['prisma', 'typescript']) {
          delete pkg.peerDependencies?.[name];
          delete pkg.peerDependenciesMeta?.[name];
        }
      }
      return pkg;
    },
  },
};
