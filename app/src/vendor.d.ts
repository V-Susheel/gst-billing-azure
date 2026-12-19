// pdfmake's browser build and its standard-font containers ship without type declarations.
declare module 'pdfmake/build/pdfmake' {
  const pdfMake: {
    addFontContainer(container: unknown): void;
    createPdf(doc: Record<string, unknown>): { getBuffer(): Promise<Uint8Array> };
  };
  export default pdfMake;
}
declare module 'pdfmake/build/standard-fonts/Helvetica' {
  const container: unknown;
  export default container;
}
declare module 'pdfmake/build/standard-fonts/Times' {
  const container: unknown;
  export default container;
}
