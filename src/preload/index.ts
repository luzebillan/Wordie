import { contextBridge, ipcRenderer } from 'electron';
import { createWordieApi } from './bridge';

contextBridge.exposeInMainWorld('wordieApi', createWordieApi(ipcRenderer));
