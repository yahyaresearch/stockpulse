'use strict';

const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('stockpulseDesktop', {
  runtime: 'electron',
  platform: process.platform,
  arch: process.arch,
  nodeVersion: process.versions.node,
  electronVersion: process.versions.electron || 'unknown',
  getAppTitle: () => 'StockPulse Multi-Warehouse Ops',
});
