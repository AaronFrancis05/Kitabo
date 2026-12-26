// @lint-path: apps/web/app/x.tsx
// @expect: no-restricted-syntax
export const x = (html: string) => <p dangerouslySetInnerHTML={{ __html: html }} />;
