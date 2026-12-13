import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { createWordieApi } from './bridge';

contextBridge.exposeInMainWorld(
  'wordieApi',
  createWordieApi(ipcRenderer, (file) => webUtils.getPathForFile(file)),
);
