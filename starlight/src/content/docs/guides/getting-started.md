---
title: Getting started
description: Install the Evo SDK and run a first query.
---

```bash
npm install @dashevo/evo-sdk
```

```js
import { EvoSDK } from '@dashevo/evo-sdk';

const sdk = new EvoSDK({ network: 'testnet' });
await sdk.connect();
console.log(await sdk.identities.balance('5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk'));
```
