export const isAvailableAsync = async () => true;
export const shared = []; // files handed to the share sheet
export const shareAsync = async (uri) => { shared.push(uri); };
export const getDocumentAsync = async () => ({ canceled: true });
