import React from 'react';
import ForgeReconciler from '@forge/react';
import { ContextGuardApp } from './shared.jsx';

ForgeReconciler.render(
  <React.StrictMode>
    <ContextGuardApp mode="panel" />
  </React.StrictMode>,
);
