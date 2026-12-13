import React from 'react';
import ForgeReconciler from '@forge/react';
import { ContextGuardApp } from './shared.jsx';

ForgeReconciler.render(
  <React.StrictMode>
    <ContextGuardApp mode="global" />
  </React.StrictMode>,
);
