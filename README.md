# Enders-Sync

**Enders** (Back**enders** + Front**enders**) **Sync**

A zero-boilerplate RPC (Remote Procedure Call) Fullstack library with separate framework adapters that makes calling server functions from the client feel like calling local functions.

## Features

- **Fullstack**: both server-side and client-side libraries
- **Zero Boilerplate**: Call server functions directly without writing fetch code
- **Built-in Authentication**: Cookie-based auth with customizable validators
- **Type-Safe**: Full TypeScript support
- **Lightweight**: Minimal dependencies
-  **Promise-Based**: Works seamlessly with async/await

## Table of Content

- [Enders-Sync](#enders-sync)
  - [Features](#features)
  - [Table of Content](#table-of-content)
  - [Installation](#installation)
  - [Adapter Packages](#adapter-packages)
  - [Quick Start](#quick-start)
    - [Server Setup](#server-setup)
    - [Client Setup](#client-setup)
    - [React Example](#react-example)
    - [Next JS Example](#next-js-example)
  - [Authentication](#authentication)
  - [Accessing Request and Response](#accessing-request-and-response)
  - [Using Express Middleware](#using-express-middleware)
  - [Security Considerations](#security-considerations)
    - [Multiple RPC Endpoints](#multiple-rpc-endpoints)
  - [API Reference](#api-reference)
    - [Server API](#server-api)
      - [`createRPC(adapter, path, setupOptions?)`](#createrpcadapter-path-setupoptions)
      - [`RPC.add(functionHandler, validator, optionalName?, options?)`](#rpcaddfunctionhandler-validator-optionalname-options)
      - [`RPC.dump()`](#rpcdump)
    - [Client API](#client-api)
      - [`new RPC(url)`](#new-rpc-url)
      - [`rpc.load( ...methods )`](#rpc-load-methods)
      - [`await rpc.call(name, params)`](#await-rpccallname-params)
  - [Endpoints](#endpoints)
  - [Error Handling](#error-handling)
    - [Server-Side Errors](#server-side-errors)
    - [Client-Side Error Handling](#client-side-error-handling)
  - [TypeScript Support](#typescript-support)
    - [Server-Side Types](#server-side-types)
    - [Client-Side Types](#client-side-types)
  - [Best Practices](#best-practices)
  - [Example: Complete App](#example-complete-app)
  - [License](#license)
  - [Contributing](#contributing)

## Installation

[Go Back](#table-of-content)

on the server, install the core package and the adapter for your framework:

```bash
npm install enders-sync enders-sync-express
```

on the client:

```bash
npm install enders-sync-client
```

## Adapter Packages

[Go Back](#table-of-content)

Adapters are published as separate packages so the core `enders-sync` package does not install framework-specific dependencies.

- `enders-sync-express`: Express adapter, exports `ExpressAdapter`
- `enders-sync-fastify`: Fastify adapter, exports `FastifyAdapter`
- `enders-sync-http`: Node HTTP adapter, exports `NodeHttpAdapter`

## Quick Start

[Go Back](#table-of-content)

### Server Setup

[Go Back](#table-of-content)

```javascript
import express from 'express';
import { createRPC } from 'enders-sync';
import { ExpressAdapter } from 'enders-sync-express';

const app = express();

// Create a public RPC endpoint (no authentication required)
const publicRPC = createRPC(new ExpressAdapter(app), '/api/public');

const publicValidator = (req) => ({
  success: true,
  metadata: { auth: { role: 'public' } }
});

// Register your functions
publicRPC.add(function getUser(metadata, userId) {
  return { id: userId, name: 'John Doe', email: 'john@example.com' };
}, publicValidator);

publicRPC.add(function calculateSum(metadata, a, b) {
  return a + b;
}, publicValidator);

app.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
});
```

### Client Setup

[Go Back](#table-of-content)

**api.js**:

```javascript
import { RPC } from 'enders-sync-client';

// Create RPC client instance
export const api = new RPC('/api/public');

// Load available functions (call once on app initialization)
api.load('getUser', 'calculateSum');

// Now call server functions as if they were local!
const user = await api.getUser(123);
console.log(user); // { id: 123, name: 'John Doe', email: 'john@example.com' }

const sum = await api.calculateSum(5, 10);
console.log(sum); // 15
```

**App.jsx**:

### React Example

[Go Back](#table-of-content)

```jsx
import { useEffect, useState } from 'react';
import { api } from './api';

function UserProfile({ userId }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getUser(userId)
      .then(setUser)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [userId]);

  if (loading) return <div>Loading...</div>;
  return <div>{user.name}</div>;
}
```

### Next JS example

[Go Back](#table-of-content)

```jsx
// app/users/[id]/page.js
import { api } from './api';

export default async function UserProfile({ params }) {
  const user = await api.getUser(params.id);
  
  return (
    <div>
      <h1>{user.name}</h1>
      {/* More user data */}
    </div>
  );
}
```

## Authentication

[Go Back](#table-of-content)

The validator function receives the full Express `Request` object, allowing you to access cookies, headers, query parameters, and more for authentication and validation.

```javascript
import express from 'express';
import jwt from 'jsonwebtoken';
import { createRPC } from 'enders-sync';
import { ExpressAdapter } from 'enders-sync-express';

const app = express();

// Create a validator for your Auth and access control
function authUser(req) {
  try {
    // Access cookies (automatically parsed by enders-sync)
    const token = req.cookies.auth_token;
    
    if (!token) {
      return { success: false };
    }
    
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    return {
      success: true,
      metadata: { 
        auth: {
          userId: decoded.userId,
          role: decoded.role 
        }
      }
    };
  } catch (error) {
    return { success: false };
  }
}

const authenticatedRPC = createRPC(
  new ExpressAdapter(app), 
  '/api/user'
);

// Access auth metadata in your functions
authenticatedRPC.add(function getMyProfile(metadata) {
  const userId = metadata.auth.userId;
  // Fetch user profile using authenticated userId
  return { id: userId, name: 'Current User' };
}, authUser);
```

## Accessing Request and Response

[Go Back](#table-of-content)

The metadata object passed to your RPC handlers includes the Express `req` and `res` objects, giving you full control when needed:

```javascript
publicRPC.add(function specialFunction(metadata, data) {
  // Access the Express request object
  const userAgent = metadata.req.headers['user-agent'];
  const clientIp = metadata.req.ip;
  
  // Access auth data
  const userId = metadata.auth.userId;
  
  // You can even manipulate the response
  metadata.res.setHeader('X-Custom-Header', 'value');
  
  return { processed: data };
}, publicValidator);
```

## Using Express Middleware

let's taking adding a rate limiter as an example

```javascript
import rateLimit from 'express-rate-limit'; // import rate limiting library here here

import express from 'express';
import { createRPC } from 'enders-sync';
import { ExpressAdapter } from 'enders-sync-express';


// setting up rate limiter
const limiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // limit each IP to 10 requests per windowMs
  message: { error: 'Too many requests, slow down!' }
});

const app = express();

// using middleware for the whole RPC path
app.use('/api/public', limiter);

// Create a public RPC endpoint (no authentication required)
const publicRPC = createRPC(new ExpressAdapter(app), '/api/public');

const publicValidator = (req) => ({
  success: true,
  metadata: { auth: { role: 'public' } }
});

```

## Security Considerations

[Go Back](#table-of-content)

- Always validate and sanitize RPC function inputs
- Use different validators for different permission levels
- Consider rate limiting for public endpoints
- The auth metadata is trusted - ensure your validator is secure
- Validator receives full Express Request object - be cautious about what you expose
- Cookie parsing is handled automatically by the library

### Multiple RPC Endpoints

[Go Back](#table-of-content)

```javascript
// Public API (no auth)
const publicRPC = createRPC(new ExpressAdapter(app), '/api/public');
const userRPC = createRPC(new ExpressAdapter(app), '/api/user');
const adminRPC = createRPC(new ExpressAdapter(app), '/api/admin');
```

**Client:**

```javascript
import { RPC } from "enders-sync-client"

export const publicAPI = new RPC('/api/public');
export const userAPI = new RPC('/api/user');
export const adminAPI = new RPC('/api/admin');

// define all RPC methods
publicAPI.load('getUser', 'calculateSum');
userAPI.load('getUserProfile');
adminAPI.load('getAdminProfile');

```

## API Reference

[Go Back](#table-of-content)

### Server API

[Go Back](#table-of-content)

Adapters are published separately from the core `enders-sync` package. Import `createRPC`, shared types, and errors from `enders-sync`, then import the framework adapter from its own package:

```javascript
import { createRPC } from 'enders-sync';
import { ExpressAdapter } from 'enders-sync-express';
import { FastifyAdapter } from 'enders-sync-fastify';
import { NodeHttpAdapter } from 'enders-sync-http';
```

#### `createRPC(adapter, path, setupOptions?)`

[Go Back](#table-of-content)

Creates an RPC endpoint on your application.

**Parameters:**

- `adapter` (FrameworkAdapter): Adapter for your framework (e.g., `new ExpressAdapter(app)` from `enders-sync-express`, `new FastifyAdapter(app)` from `enders-sync-fastify`, or `new NodeHttpAdapter()` from `enders-sync-http`).
- `path` (string): Base path for the RPC endpoint (e.g., `/api/public`)
- `setupOptions` (RPCAdapterSetupOptions, optional): Configuration for the adapter, such as `maxBodySize` and `maxFileSize`.

**Returns:** `RPC` instance

**Validator Function (passed to methods):**

```typescript
type Validator = (req: Request) => {
  success: boolean;
  metadata?: {
    auth: Record<string, string | number>;
  };
}
```

The validator receives the full `Request` object with cookies already parsed. Return `success: true` with optional metadata to allow the request, or `success: false` to reject it.

#### `RPC.add(functionHandler, validator, optionalName?, options?)`

[Go Back](#table-of-content)

Registers a function to be callable via RPC.

**Parameters:**

- `functionHandler` (Function): The function to register
- `validator` (Validator): Authentication validator function for this specific method
- `optionalName` (string, optional): Custom name for the function (defaults to function.name)
- `options` (RPCRegistrationOptions, optional): Additional options for the method, including `limits` (`bodySize`, `fileSize`).

**Requirements:**

- Function must be a named function (not arrow function) unless you provide `optionalName`
- First parameter must be `metadata` (contains `auth`, `req`, and `res`)
- Remaining parameters are the RPC call arguments

```javascript
// Using function name
rpc.add(function myFunction(metadata, param1, param2) {
  // Your logic here
  return result;
}, myValidator);

// Using custom name
const handler = function(metadata, param1) {
  return result;
};
rpc.add(handler, myValidator, 'customName', {
  limits: { bodySize: '5mb' }
});
```

#### `RPC.dump()`

[Go Back](#table-of-content)

Returns an array of all registered function names.

```javascript
const functions = rpc.dump();
console.log(functions); // ['getUser', 'calculateSum', ...]
```

### Client API

[Go Back](#table-of-content)

#### `new RPC(url)`

[Go Back](#table-of-content)

Creates a new RPC client instance.

**Parameters:**

- `url` (string): Base URL of the RPC endpoint (e.g., `/api/public`)

#### `rpc.load( ...methods )`

[Go Back](#table-of-content)

declares the specified RPC functions from the server. Must be called before using any remote functions.

**Parameters:**

- `methods` (string[]): List of function names to load

#### `rpc.call(name, params)`

[Go Back](#table-of-content)

Manually call an RPC function (usually not needed - use auto-generated methods instead).

**Parameters:**

- `name` (string): Function name
- `params` (Array): Function parameters

**Returns:** `Promise<any>`

## Endpoints

[Go Back](#table-of-content)

When you create an RPC endpoint at `/api/public`, one route is automatically created:

- `POST /api/public/call` - Executes RPC calls

## Error Handling

[Go Back](#table-of-content)

### Server-Side Errors

[Go Back](#table-of-content)

Enders-Sync supports structured error handling through the `RPCError` class and the `RPC.handleError` registry. You can define central error handlers based on labels, and throw `RPCError` inside your functions.

```javascript
import { RPCError } from 'enders-sync';

// 1. Define an error handler for a specific label
publicRPC.handleError('MISSING_DATA', (params) => {
  return `Data is required for operation on ${params.resource}`;
});

publicRPC.add(function riskyOperation(metadata, data) {
  if (!data) {
    // 2. Throw an RPCError (status_code, label, params)
    throw new RPCError(400, 'MISSING_DATA', { resource: 'user' });
  }
  // Process data
  return result;
}, publicValidator);
```

### Client-Side Error Handling

[Go Back](#table-of-content)

When a server throws an `RPCError` or returns a non-200 status code, the client library automatically throws an Error containing the structured backend message.

```javascript
try {
  const result = await api.riskyOperation(null);
} catch (error) {
  // Output: RPC function error from backend: riskyOperation() Data is required for operation on user
  console.error(error.message);
}

// Or with promises
api.riskyOperation(data)
  .then(result => console.log('Success:', result))
  .catch(error => console.error('Error:', error));
```

## TypeScript Support

[Go Back](#table-of-content)

### Server-Side Types

[Go Back](#table-of-content)

```typescript
import { type Metadata, type RPCHandler } from 'enders-sync';
import { type Request } from 'express';

interface User {
  id: number;
  name: string;
  email: string;
}

const getUser: RPCHandler = function(
  metadata: Metadata,
  userId: number
): User {
  return {
    id: userId,
    name: 'John Doe',
    email: 'john@example.com'
  };
};

// Custom validator with types
const myValidator = (req: Request): ValidatorReturn => {
  const token = req.cookies.token;
  
  if (!token) {
    return { success: false };
  }
  
  return {
    success: true,
    metadata: {
      auth: {
        userId: 123,
        role: 'admin'
      }
    }
  };
};

// Register the function
publicRPC.add(getUser, myValidator);
```

### Client-Side Types

[Go Back](#table-of-content)

```typescript
import { RPC } from 'enders-sync-client';

interface User {
  id: number;
  name: string;
  email: string;
}

export interface PublicAPI {
  getUser(userId: number): Promise<User>;
  calculateSum(a: number, b: number): Promise<number>;
}

export const public_api = new RPC('/api/public') as unknown as PublicAPI;
public_api.load('getUser', 'calculateSum');

// Now you get full type safety!
const user: User = await public_api.getUser(123);
```

## Best Practices

[Go Back](#table-of-content)

1. **Initialize once**: Call `api.load( ...methods )` to declare available RPC methods globally
2. **Error handling**: Always handle errors from RPC calls
3. **Named functions**: Use named functions (not arrow functions) for RPC handlers, or provide custom names
4. **Validation**: Validate input parameters in your RPC functions
5. **Authentication**: Use different RPC endpoints for different permission levels
6. **Async operations**: RPC handlers can be async functions
7. **Metadata structure**: Always structure your validator metadata with an `auth` property
8. **Cookie parsing**: Cookies are automatically parsed - access them via `req.cookies`

## Example: Complete App

[Go Back](#table-of-content)

**server.js**:

```javascript
import express from 'express';
import { createRPC } from 'enders-sync';
import { ExpressAdapter } from 'enders-sync-express';

const app = express();

const publicValidator = (req) => ({
  success: true,
  metadata: { auth: {} }
});
const publicRPC = createRPC(new ExpressAdapter(app), '/api/public');

// Database mock
const users = [
  { id: 1, name: 'Alice', email: 'alice@example.com' },
  { id: 2, name: 'Bob', email: 'bob@example.com' }
];

publicRPC.add(function getUsers(metadata) {
  return users;
}, publicValidator);

publicRPC.add(function getUserById(metadata, id) {
  const user = users.find(u => u.id === id);
  if (!user) throw new Error('User not found');
  return user;
}, publicValidator);

publicRPC.add(async function searchUsers(metadata, query) {
  // Simulate async database query
  await new Promise(resolve => setTimeout(resolve, 100));
  return users.filter(u => 
    u.name.toLowerCase().includes(query.toLowerCase())
  );
}, publicValidator);

// Example with request/response access
publicRPC.add(function getClientInfo(metadata) {
  return {
    ip: metadata.req.ip,
    userAgent: metadata.req.headers['user-agent']
  };
}, publicValidator);

app.listen(3000, () => {
  console.log('Server running on http://localhost:3000');
});
```

**api.js**:

```javascript
import { RPC } from 'enders-sync-client';

export const api = new RPC('/api/public');
```

**app.js**:

```javascript
import { api } from './api.js';

// Initialize
api.load('getUsers', 'getUserById', 'searchUsers', 'getClientInfo');

// Use anywhere in your app
const users = await api.getUsers();
console.log(users);

const alice = await api.getUserById(1);
console.log(alice);

const results = await api.searchUsers('bob');
console.log(results);

const clientInfo = await api.getClientInfo();
console.log(clientInfo);
```

## License

[Go Back](#table-of-content)

MIT © Hussein Layth Al-Madhachi

## Contributing

[Go Back](#table-of-content)

Contributions are welcome! Please feel free to submit a Pull Request.
