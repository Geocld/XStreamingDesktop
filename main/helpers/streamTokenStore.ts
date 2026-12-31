import { readCredential, writeCredential, clearCredential } from './credentialStorage';

export const saveStreamToken = (token: any) => writeCredential('streamToken', token);
export const getStreamToken = (): any => readCredential('streamToken') ?? null;
export const clearStreamToken = () => clearCredential('streamToken');

export const isStreamTokenValid = (token: any) => {
  if (!token) {
    return false;
  }
  const {data, _objectCreateTime} = token;
  if (!data || !data.durationInSeconds) {
    return false;
  }
  return (
    _objectCreateTime + data.durationInSeconds * 1000 - new Date().getTime() >
    60 * 1000
  );
};
