import { contextBridge } from 'electron';

const wordieApi: Readonly<Record<string, never>> = Object.freeze({});

contextBridge.exposeInMainWorld('wordieApi', wordieApi);
