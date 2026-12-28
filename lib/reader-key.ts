/** Whether the reader service turned down Julia's key: it is wrong, or its free allowance is spent. */
export const readerKeyRefused = (tried: string | undefined) => /\breader=refused-40[12]\b/.test(tried ?? '');
