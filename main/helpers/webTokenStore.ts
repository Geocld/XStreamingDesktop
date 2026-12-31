import { readCredential, writeCredential, clearCredential } from './credentialStorage';

export const saveWebToken = (token: any) => writeCredential('webToken', token);
export const getWebToken = (): any => readCredential('webToken') ?? null;
export const clearWebToken = () => clearCredential('webToken');

const calculateSecondsLeft = (date: any) => {
  const expiresOn = date;
  const currentDate = new Date();
  return Math.floor((expiresOn.getTime() - currentDate.getTime()) / 1000);
};

export const isWebTokenValid = (token: any) => {
  if (!token || !token.data || !token.data.NotAfter) {
    return false;
  }
  if (calculateSecondsLeft(new Date(token.data.NotAfter)) <= 0) {
    return false;
  }

  return true;
};
