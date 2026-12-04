# Mega Juegos frontend

React 19 and TypeScript application built with Vite. The checkout flow is managed
by Redux and communicates with the backend API and Wompi card-tokenization API.

## Source layout

```text
src/
  App.tsx                    Checkout-flow coordinator and shared async state
  App.css, index.css         Application and global styles
  main.tsx                   React entry point and Redux provider
  store.ts                   Checkout state, actions, and local persistence
  checkout/
    CheckoutScreens.tsx      Catalog, details, summary, and status screens
    formatters.ts             Card validation/formatting and display helpers
    payment.ts                Consent types, tokenization, and provider errors
  App.test.ts                 Card validation unit tests
  checkout.test.tsx           Checkout flow and payment interaction tests
  store.test.ts               Checkout persistence tests
```

`App.tsx` coordinates state transitions and side effects; the screen components
receive data and callbacks through props. The checkout helpers keep payment and
formatting rules out of presentation code.

## Commands

Run these from the `frontend` directory:

```powershell
npm install
npm run dev
npm test
npm run test:cov
npm run lint
npm run build
```

Set `VITE_API_URL` to override the backend base URL (defaults to
`http://localhost:3000`). `VITE_WOMPI_PUBLIC_KEY` is used for Wompi card
tokenization; do not put private keys in frontend environment variables.
