import React from 'react';
import ForgeReconciler from '@forge/react';
import { VantiqApp } from './shared.jsx';

ForgeReconciler.render(
  <React.StrictMode>
    <VantiqApp mode="global" />
  </React.StrictMode>,
);
