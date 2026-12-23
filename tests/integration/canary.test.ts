import { BasisTheoryClient } from "../../src";
import { ConflictError, NotFoundError, UnauthorizedError, UnprocessableEntityError } from "../../src/api";
import { randomUUID } from "node:crypto";
import type { TokensClient } from "../../src/api/resources/tokens/client/Client";
import { Blob } from "buffer";

expect.extend({
    toBeGuid(received) {
        const guidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const pass = guidPattern.test(received);
        if (pass) {
            return {
                message: () => `expected ${received} not to be a GUID`,
                pass: true,
            };
        } else {
            return {
                message: () => `expected ${received} to be a GUID`,
                pass: false,
            };
        }
    },
});

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getManagementClient() {
    return new BasisTheoryClient({
        apiKey: process.env.BT_MGT_API_KEY,
        environment: process.env.BT_API_URL,
    });
}

function getPrivateClient() {
    return new BasisTheoryClient({
        apiKey: process.env.BT_PVT_API_KEY,
        environment: process.env.BT_API_URL,
    });
}

function getPrivateTestTenantClient() {
    return new BasisTheoryClient({
        apiKey: process.env.BT_PVT_TEST_API_KEY,
        environment: process.env.BT_API_URL,
    });
}

async function createToken(client: BasisTheoryClient, cardNumber: string, requestOptions?: TokensClient.IdempotentRequestOptions) {
    let token = await client.tokens.create({
        type: "card",
        data: {
            number: cardNumber,
            expiration_month: 4,
            expiration_year: 2025,
            cvc: 123,
        },
        metadata: {
            customer_id: "3181",
        },
        searchIndexes: ["{{ data.expiration_month }}", "{{ data.number | last4 }}"],
        fingerprintExpression: "{{ data.number }}",
        mask: {
            number: "{{ data.number, reveal_last: 4 }}",
            cvc: "{{ data.cvc }}",
        },
        deduplicateToken: false,
        containers: ["/pci/high/"],
    }, requestOptions);
    let tokenId = token.id;
    return tokenId;
}

async function ensureTokenDeleted(client: BasisTheoryClient, tokenId: string) {
    try {
        await client.tokens.get(tokenId!);
        fail('Should have raised a 404 for token not found');
    } catch (err) {
        expect(err).toBeInstanceOf(NotFoundError);
    }
}

async function getAndValidateCardNumber(client: BasisTheoryClient, tokenId: string, cardNumber: string) {
    var t = await client.tokens.get(tokenId!);
    expect((t.data as any).number).toBe(cardNumber);
}

async function createProxy(managementClient: BasisTheoryClient, applicationId: string) {
    const proxy = await managementClient.proxies.create({
        name: "(Deletable) node-SDK-" + randomUUID(),
        destinationUrl: "https://echo.basistheory.com/" + randomUUID(),
        application: {
            id: applicationId,
        },
    });
    let proxyId = proxy.id;
    return proxyId;
}

async function deleteProxy(managementClient: BasisTheoryClient, proxyId: string) {
    await managementClient.proxies.delete(proxyId!);
}

async function createReactor(managementClient: BasisTheoryClient, applicationId: string) {
    let reactor = await managementClient.reactors.create({
        name: "(Deletable) node-SDK-" + randomUUID(),
        code: "module.exports = function (req) {return {raw: req.args}}",
        application: {
            id: applicationId,
        },
    });
    let reactorId = reactor.id;
    return reactorId;
}

async function react(client: BasisTheoryClient, reactorId: string) {
    let expected = {
        key1: "Key1-" + randomUUID(),
        key2: "Key2-" + randomUUID(),
    };
    let react = await client.reactors.react(reactorId!, {
        args: expected,
    });
    expect((react.raw as any).key1).toBe(expected.key1);
    expect((react.raw as any).key2).toBe(expected.key2);
}

async function deleteReactor(managementClient: BasisTheoryClient, reactorId: string) {
    await managementClient.reactors.delete(reactorId!);
}

async function createWebhook(client: BasisTheoryClient, url: string) {
    const webhook = await client.webhooks.create({
        name: "(Deletable) node-SDK-" + randomUUID(),
        url: url,
        events: ["token.created"],
    });
    const webhookId = webhook.id;
    return webhookId;
}

async function getAndValidateWebhookUrl(client: BasisTheoryClient, webhookId: string, url: string) {
    const webhook = await client.webhooks.get(webhookId);
    expect(webhook.url).toEqual(url);
}

async function updateWebhook(client: BasisTheoryClient, webhookId: string, updateUrl: string) {
    await client.webhooks.update(webhookId, {
        name: "(Deletable) node-SDK-" + randomUUID(),
        url: updateUrl,
        events: ["token.created", "token.updated"],
    });
}

async function updateToken(client: BasisTheoryClient, tokenId: string, updateCardNumber: string) {
    await client.tokens.update(tokenId!, {
        data: {
            number: updateCardNumber,
        },
    });
}

async function safeDelete(label: string, deleteFn: () => Promise<unknown>) {
    try {
        await deleteFn();
    } catch (err) {
        // Best-effort cleanup: a failed delete must not mask the test result
        // or prevent deleting the other resources.
        console.warn(`Failed to clean up ${label}:`, err);
    }
}

async function createApplication(managementClient: BasisTheoryClient) {
    const application = await managementClient.applications.create({
        type: "private",
        name: "(Deletable) node-SDK-" + randomUUID(),
        permissions: ["token:use"],
    });
    let applicationId = application.id;
    return applicationId;
}

describe('Authentication', () => {
    it.skip('should fail on unauthorized', async () => {
        // Open API spec invalidly specify a `ProblemDetails` error body
        // when actually no response body is returned
        const client = new BasisTheoryClient({
            apiKey: "INVALID",
            environment: process.env.BT_API_URL,
        });
        try {
            let tenant = await client.tenants.self.get();
            fail('Should have raised an UnauthorizedError');
        } catch (error) {
            if (!(error instanceof UnauthorizedError)) {
                throw error;
            }
            expect(error.message).toEqual("UnauthorizedError");
        }
    });

    it('should authenticate at instance', async () => {
        const client = new BasisTheoryClient({
            apiKey: process.env.BT_MGT_API_KEY,
            environment: process.env.BT_API_URL,
        });
        await client.tenants.self.get();
    });
});

describe('Request Correlation', () => {
    it('should support request headers', async () => {
        const client = getManagementClient();
        await client.tenants.self.get({
            correlationId: randomUUID()
        });
    });
});

describe('Documents', () => {
    it('should support lifecyle', async () => {
        const client = getPrivateClient();
        const originalContent = 'Hello World';
        const blob = new Blob([originalContent], { type: 'text/plain' });

        // Upload
        const uploaded = await client.documents.upload({
                document: blob,
                request: {
                    metadata: {
                        "attribute 1": "value 1"
                    }
                }
            }
        );

        const retrievedInfo = await client.documents.get(uploaded.id!);
        expect(retrievedInfo.contentType).toBe('text/plain');
        expect(retrievedInfo.metadata).toEqual({
            "attribute 1":"value 1"
        });

        // Download and verify content
        const download = await client.documents.data.get(uploaded.id!);
        const stream: ReadableStream<Uint8Array> = download.stream();
        const downloadedContent = await new Response(stream).text();
        expect(downloadedContent).toBe(originalContent);

        await client.documents.delete(uploaded.id!);

        try {
            await client.documents.get(uploaded.id!);
            fail('Should have raised a 404 for document not found');
        } catch (err) {
            expect(err).toBeInstanceOf(NotFoundError);
        }

    });
});

describe('Proxies', () => {
    it('should support lifecycle', async () => {
        const client = getManagementClient();
        const applicationId = await createApplication(client);
        let proxyId: string | undefined;
        try {
        const proxy = await client.proxies.create({
            name: "(Deletable) node-SDK-" + randomUUID(),
            destinationUrl: 'https://example.com/api',
            requestTransform: {
                code: `
                  module.exports = async function (req) {
                    // Do something with req.configuration.SERVICE_API_KEY
            
                    return {
                      headers: req.args.headers,
                      body: req.args.body
                    };
                  };
                `
            },
            responseTransform: {
                code: `
                  module.exports = async function (req) {
                    // Do something with req.configuration.SERVICE_API_KEY
            
                    return {
                      headers: req.args.headers,
                      body: req.args.body
                    };
                  };
                `
            },
            configuration: {
                SERVICE_API_KEY: 'key_abcd1234',
            },
            application: {
                id: applicationId
            },
            requireAuth: true
        });
        proxyId = proxy.id!;

        const updatedProxy = await client.proxies.update(
            proxyId,
            {
                name: "(Deletable) node-SDK-" + randomUUID(),
                destinationUrl: 'https://example.com/api',
                requestTransform: {
                    code: `
                  module.exports = async function (req) {
                    // Do something with req.configuration.SERVICE_API_KEY
            
                    return {
                      headers: req.args.headers,
                      body: req.args.body
                    };
                  };
                `
                },
                responseTransform: {
                    code: `
                  module.exports = async function (req) {
                    // Do something with req.configuration.SERVICE_API_KEY
            
                    return {
                      headers: req.args.headers,
                      body: req.args.body
                    };
                  };
                `
                },
                configuration: {
                    SERVICE_API_KEY: 'key_abcd1234',
                },
                application: {
                    id: applicationId
                },
                requireAuth: true
            });
        expect(updatedProxy.id).toBe(proxyId);

        await client.proxies.update(proxyId, {
            name: "(Deletable) node-SDK-" + randomUUID(),
            destinationUrl: "https://example.com/api",
            configuration: {
                SERVICE_API_KEY: "key_abcd1234",
            }
        });
        } finally {
            if (proxyId) {
                await safeDelete("proxy " + proxyId, () => client.proxies.delete(proxyId!));
            }
            if (applicationId) {
                await safeDelete("application " + applicationId, () => client.applications.delete(applicationId!));
            }
        }
    });
});

describe('Reactors', () => {
    it('should support lifecycle', async () => {
        const managementClient = getManagementClient();
        const applicationId = await createApplication(managementClient);
        let reactorId: string | undefined;
        try {
        const reactor = await managementClient.reactors.create({
            name: "(Deletable) node-SDK-" + randomUUID(),
            code: `
                module.exports = async function (req) {
                  // Do something with req.configuration.SERVICE_API_KEY
            
                  return {
                    raw: {
                      foo: "bar"
                    }
                  };
                };
              `,
            configuration: {
                SERVICE_API_KEY: "key_abcd1234",
            },
            application: {
                id: applicationId,
            }
        });
        reactorId = reactor.id!;

        const updateReactor = await managementClient.reactors.update(
            reactorId,
            {
                name: "(Deletable) node-SDK-" + randomUUID(),
                code: `
                module.exports = async function (req) {
                  // Do something with req.configuration.SERVICE_API_KEY
            
                  return {
                    raw: {
                      foo: "bar"
                    }
                  };
                };
              `,
                configuration: {
                    SERVICE_API_KEY: "key_abcd1234",
                },
                application: {
                    id: applicationId,
                }
            }
        );
        expect(updateReactor.id).toEqual(reactorId);

        const patchReactor = await managementClient.reactors.patch(
            reactorId,
            {
                name: "(Deletable) node-SDK-" + randomUUID(),
                configuration: {
                    SERVICE_API_KEY: "key_abcd1234",
                }
            }
        );

        const client = getPrivateClient();
        const reactResponse = await client.reactors.react(
            reactorId,
            {
                args: {
                    foo: "bar"
                }
            }
        );
        // @ts-ignore
        expect(reactResponse.raw.foo).toEqual("bar");

        const reactAsyncResponse = await client.reactors.reactAsync(
            reactorId,
            {
                args: {
                    foo: "bar"
                }
            }
        );
        // @ts-ignore
        expect(reactAsyncResponse.asyncReactorRequestId).toBeDefined();

        // Poll for the async reactor result before deleting the reactor.
        // Deleting while the Hangfire job is still queued causes vault-api errors and noisy Datadog alerts.
        // @ts-ignore
        const asyncReactorRequestId = reactAsyncResponse.asyncReactorRequestId as string;
        const pollStart = Date.now();
        const pollTimeoutMs = 20000;
        const pollIntervalMs = 500;
        while (true) {
            try {
                await client.reactors.results.get(reactorId, asyncReactorRequestId);
                break;
            } catch (err) {
                if (!(err instanceof NotFoundError)) {
                    throw err;
                }
                if (Date.now() - pollStart >= pollTimeoutMs) {
                    throw new Error(
                        `Timed out after ${pollTimeoutMs}ms waiting for async reactor result ${asyncReactorRequestId}`,
                    );
                }
                await sleep(pollIntervalMs);
            }
        }

        } finally {
            if (reactorId) {
                await safeDelete("reactor " + reactorId, () => managementClient.reactors.delete(reactorId!));
            }
            if (applicationId) {
                await safeDelete("application " + applicationId, () => managementClient.applications.delete(applicationId!));
            }
        }
    }, 30000);
});

describe('Tokens', () => {
    it('should create and update', async () => {
        const client = getPrivateClient();
        const data = "Sensitive Value " + randomUUID();
        const token = await client.tokens.create({
            type: "token",
            data,
            mask: "{{ data | reveal_last: 4 }}",
            containers: ["/general/high/"],
            metadata: {
                nonSensitiveField: "Non-Sensitive Value",
            },
            searchIndexes: ["{{ data }}", "{{ data | last4 }}"],
            fingerprintExpression: "{{ data }}",
            deduplicateToken: false,
            expiresAt: "8/26/2030 7:23:57 PM -07:00",
        }
        );
        expect(token.id).toBeDefined();

        try {
            const updateToken = await client.tokens.update(token.id!, {
                data,
                mask: "{{ data | reveal_last: 4 }}",
                metadata: {
                    nonSensitiveField: "Non-Sensitive Value",
                },
                searchIndexes: ["{{ data }}", "{{ data | last4 }}"],
                fingerprintExpression: "{{ data }}",
            });
            expect(updateToken.id).toBe(token.id);
        } finally {
            await safeDelete("token " + token.id, () => client.tokens.delete(token.id!));
        }
    })

    it('should deduplicate', async () => {
        const client = getPrivateClient();
        const request = {
            type: "token",
            data: "Sensitive Value " + randomUUID(),
            fingerprintExpression: "{{ data }}",
            deduplicateToken: true,
        };

        const token = await client.tokens.create(request);
        expect(token.id).toBeDefined();

        try {
            const duplicate = await client.tokens.create(request);
            expect(duplicate.id).toBe(token.id);
        } finally {
            await safeDelete("token " + token.id, () => client.tokens.delete(token.id!));
        }
    })
});

describe('Tokenize', () => {
    it('should tokenize (basic)', async () => {
        const client = getPrivateClient();
        const response = await client.tokens.tokenize({
            "first_name": "John",
            "last_name": "Doe"
        });
        // @ts-ignore
        expect(response.first_name).toBeDefined();
        // @ts-ignore
        expect(response.last_name).toBeDefined();
    });

    it('should tokenize', async () => {
        const client = getPrivateClient();
        const token = await client.tokens.tokenize({
            type: "token",
            data: "Sensitive Value",
            metadata: {
                "nonSensitive": "Non-Sensitive Value"
            },
            search_indexes: [
                "{{ data }}"
            ],
            fingerprint_expression: "{{ data }}"

        });
        // @ts-ignore
        expect(token.id).toBeDefined();
    });

    it('should tokenize (card)', async () => {
        const client = getPrivateClient();
        const token = await client.tokens.tokenize({
            type: "card",
            data: {
                number: "4242424242424242",
                expiration_month: 12,
                expiration_year: 2025,
                cvc: "123",
            },
            metadata: {
                nonSensitiveField: "Non-Sensitive Value",
            },
        });
        // @ts-ignore
        expect(token.id).toBeDefined();
    });

    it('should tokenize (array)', async () => {
        const client = getPrivateClient();
        const response = await client.tokens.tokenize([
            "John",
            "Doe",
            {
                type: "card",
                data: {
                    number: "4242424242424242",
                    expiration_month: 12,
                    expiration_year: 2025,
                    cvc: "123",
                },
                metadata: {
                    nonSensitiveField: "Non-Sensitive Value",
                },
            },
            {
                type: "token",
                data: "Sensitive Value",
            },
        ]);
        // @ts-ignore
        expect(response.length).toBe(4);
        // @ts-ignore
        expect(response[0]).toBeGuid()
        // @ts-ignore
        expect(response[1]).toBeGuid()
        // @ts-ignore
        expect(response[2].id).toBeGuid()
        // @ts-ignore
        expect(response[3].id).toBeGuid()
    });

    it('should tokenize (composite)', async () => {
        const client = getPrivateClient();
        const response = await client.tokens.tokenize({
            first_name: "John",
            last_name: "Doe",
            primary_card: {
                type: "card",
                data: {
                    number: "4242424242424242",
                    expiration_month: 12,
                    expiration_year: 2025,
                    cvc: "123",
                },
            },
            sensitive_tags: [
                "preferred",
                {
                    type: "token",
                    data: "vip",
                },
            ],
        });
        // @ts-ignore
        expect(response.first_name).toBeGuid();
        // @ts-ignore
        expect(response.last_name).toBeGuid();
        // @ts-ignore
        expect(response.primary_card.id).toBeGuid();
        // @ts-ignore
        expect(response.sensitive_tags.length).toBe(2);
        // @ts-ignore
        expect(response.sensitive_tags[0]).toBeGuid();
        // @ts-ignore
        expect(response.sensitive_tags[1].id).toBeGuid();
    });
});

describe('detokenize', () => {
    it('should detokenize', async () => {
        const client = getPrivateClient();
        const tokenId = await createToken(client, "4242424242424242");
        const actual = await client.tokens.detokenize({
            "card_number": `{{ ${tokenId} | json: '$.number' }}`
        });
        //@ts-ignore
        expect(actual.card_number).toBe("4242424242424242")
    });

    it('should detokenize (array)', async () => {
        const client = getPrivateClient();
        const tokenId = await createToken(client, "4242424242424242");
        const tokenId2 = await createToken(client, "4111111111111111");
        const actual = await client.tokens.detokenize({
            "tokens": [
                `{{ ${tokenId} }}`,
                `{{ ${tokenId2} }}`,
            ]
        });
        //@ts-ignore
        expect(actual.tokens[0].number).toBe("4242424242424242");
        //@ts-ignore
        expect(actual.tokens[1].number).toBe("4111111111111111");
    });
});

describe('enrichments', () => {
    it('should return bank account verification', async () => {
        const client = getPrivateClient();
        const token = await client.tokens.create({
            type: "bank",
            data: {
                routing_number: "021000021",
                account_number: "00001"
            }
        });
        const actual = await client.enrichments.bankAccountVerify({
            tokenId: token.id!
        });
        //@ts-ignore
        //This should work, but the Open API spec does not specify a response object (ie: it is defined as `void`)
        expect(actual.status).toBe("enabled");
    });
});

describe('google pay', () => {
    it('should call; Expect signing key expired error', async () => {
        // This is a canary test to ensure the SDK generation did not change object types
        const client = getPrivateTestTenantClient();

        const jsonString =
            '{"signature":"MEQCIBnz8wKrUi3qrLSn6KSrTcNIo6YcOzrfre7X49S27MrKAiBMF70q7EHe0Bw8uva77pclggSiPMRTFRFl7TZILyACOQ\u003d\u003d","intermediateSigningKey":{"signedKey":"{\\"keyValue\\":\\"MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEnK9rrDl5FJalSwcoZD3qB5EYcA/sYVTH2Nbh6y/EZArFvvBRQA1eI3BIv1iZeCkBLd/A2nU1ve7xENoPOfp7+Q\\\\u003d\\\\u003d\\",\\"keyExpiration\\":\\"1737724267469\\"}","signatures":["MEQCIHugFzQtVBVNizwkMhG/POcZAmRRXyeiZpt3aFwBzt5cAiBSOY4pfT4tQGWzZjkldbYkpBwWGpSasxRmlt7XPNOaLQ\u003d\u003d"]},"protocolVersion":"ECv2","signedMessage":"{\\"encryptedMessage\\":\\"XURDnvPAIhAKT9rARBV9RT0/yVTesT/w0UniXCJflwu2TkE54UnP7ZmWBo0gKjTJIU3j8D1Rntw2Ywr2UDLbZor+UoeZltzZOAv6iAR4MfvCLSzlh3HcjechwqZM8oxSF2iZoD2XrNqOgaYbOY1EaYoLx1JpftZDuTqSDLYa+szsoPjAUgzBO5TJZTDIa3zDNAdK3UtAPwutL1M4pTyuFhUKOC12J3RzZdaGFANbKSc8vdfqnR1hqsvsEt1sWPf2O3yty91klSA7FDckvwlKfRoNyQMDhaDkEvYUi75uxcjCRHE0Jjbj61bZriSTXiG2KWNF2OKpz7l61kgPJxCpK7A7TV3P4pBLwW7DYbRusO6FupLehxOZl9nBpVfApytCZGjaSXT7QfPpxdBv8j2VfKsodOf/dwv2Thrra9a6ZzFWsUz4l7Jbr4MCBLhXH4lSuxKrlA2Rf/CVPTgz8b88cYpEDZyqLJxDstwy74/Nl7Mjc4V7thzmdskAeYSuZXKXyyeo3BHqkguRkeagEwuHiZoem2V4W2qWOF8hYn14KY3cXXNcVA\\\\u003d\\\\u003d\\",\\"ephemeralPublicKey\\":\\"BHBDKlM3tik4o9leEkHu+875bHbORaCK7dDeXFCRmv4bzWJw/4bsvtBtaBH3SW5JXkE/6pkRYAtjFzQmHMRQYvc\\\\u003d\\",\\"tag\\":\\"Hle3Oafx5sfUc3U3sCQgV0tRPhCAvPlVLYiqvbPyTYY\\\\u003d\\"}"}';

        const jsonObject = JSON.parse(jsonString);

        try {
            await client.googlePay.create({
                googlePaymentData: jsonObject
            });
        } catch (err) {
            expect(err).toBeInstanceOf(UnprocessableEntityError);
            expect((err as any).body.detail).toContain('Failed to process the Google Pay token; the token payload is invalid or malformed.');
        }
    });
});

describe('token intents', () => {
    it('should call token intents', async () => {
        const client = getPrivateClient();
        const tokenIntent = await client.tokenIntents.create({
            type: "card",
            data: {
                number: '4242424242424242',
                expiration_month: 12,
                expiration_year: 2025,
                cvc: '123'
            },
        });
        //@ts-ignore
        expect(tokenIntent.id!).toBeGuid();
    });
});

describe('client encryption keys', () => {
    it('should support lifecycle', async () => {
        const client = getManagementClient();

        const key = await client.keys.create();
        expect(key.keyId).toBeDefined();
        expect(key.publicKeyPem).toBeDefined();

        const retrievedKey = await client.keys.get(key.keyId!);
        expect(retrievedKey.keyId).toBe(key.keyId);
        expect(retrievedKey.expiresAt).toBeDefined();

        await client.keys.delete(key.keyId!);

        try {
            await client.keys.get(key.keyId!);
            fail('Should have raised a 404 for key not found');
        } catch (err) {
            expect(err).toBeInstanceOf(NotFoundError);
        }
    });
});

describe('Canary', () => {
    it('should call tenant/self', async () => {
        const client = getManagementClient();
        let tenant = await client.tenants.self.get();
        expect(tenant.name).toBe("SDK Integration Tests")
    })

    it('should support token lifecycle', async () => {
        const client = getPrivateClient();
        const managementClient = getManagementClient();

        let tokenId: string | undefined;
        let applicationId: string | undefined;
        let proxyId: string | undefined;
        let reactorId: string | undefined;
        try {
            // Create Token
            const cardNumber = "6011000990139424";
            tokenId = await createToken(client, cardNumber);
            await getAndValidateCardNumber(client, tokenId!, cardNumber);

            const updateCardNumber = "4242424242424242";
            await updateToken(client, tokenId!, updateCardNumber);
            await getAndValidateCardNumber(client, tokenId!, updateCardNumber);

            // Create Application
            const application = await managementClient.applications.create({
                type: 'private',
                name: '(Deletable) node-SDK-' + randomUUID(),
                permissions: ['token:use']
            });
            applicationId = application.id;

            // Create / Delete Proxy
            proxyId = await createProxy(managementClient, applicationId!);
            // Missing ability to call proxies from SDK
            // The definition is missing from the Basis Theory OpenApi specs
            await deleteProxy(managementClient, proxyId!);
            proxyId = undefined;

            // Reactors
            reactorId = await createReactor(managementClient, applicationId!);
            await react(client, reactorId!);
            await deleteReactor(managementClient, reactorId!);
            reactorId = undefined;

            await managementClient.applications.delete(applicationId!)
            applicationId = undefined;

            await client.tokens.delete(tokenId!);
            await ensureTokenDeleted(client, tokenId!);
            tokenId = undefined;
        } finally {
            if (proxyId) {
                await safeDelete("proxy " + proxyId, () => deleteProxy(managementClient, proxyId!));
            }
            if (reactorId) {
                await safeDelete("reactor " + reactorId, () => deleteReactor(managementClient, reactorId!));
            }
            if (applicationId) {
                await safeDelete("application " + applicationId, () => managementClient.applications.delete(applicationId!));
            }
            if (tokenId) {
                await safeDelete("token " + tokenId, () => client.tokens.delete(tokenId!));
            }
        }
    }, 10000);

    it('should support idempotency headers', async () => {
        const client = getPrivateClient();
        const requestOptions = { idempotencyKey: randomUUID() };
        const cardNumber = "6011000990139424";
        const tokenIds = new Set<string>();

        async function createWithKey(number: string, retries = 0): Promise<string> {
            for (let attempt = 0; ; attempt++) {
                try {
                    const tokenId = await createToken(client, number, requestOptions);
                    if (!tokenId) {
                        throw new Error("Expected a token ID");
                    }
                    tokenIds.add(tokenId);
                    return tokenId;
                } catch (err) {
                    if (attempt >= retries || !(err instanceof ConflictError) || err.statusCode !== 409 ||
                        (err.body as { title?: string } | undefined)?.title !== "Idempotency Key Conflict") {
                        throw err;
                    }
                    await sleep(100 * 2 ** attempt);
                }
            }
        }

        try {
            const firstTokenId = await createWithKey(cardNumber);
            const replayTokenId = await createWithKey(cardNumber, 2);
            expect(replayTokenId).toBe(firstTokenId);

            await expect(createWithKey("4242424242424242")).rejects.toMatchObject({
                statusCode: 409,
                body: { title: "Idempotency Key Reuse" },
            });
        } finally {
            for (const tokenId of tokenIds) {
                await safeDelete("token " + tokenId, () => client.tokens.delete(tokenId));
            }
        }
    });

    it('should paginate on tokens/list v2', async () => {
        const client = getPrivateClient();
        const pageSize = 3;

        const tokens = await client.tokens.listV2({
            size: pageSize,
        });

        let count = 0;
        for await (const token of tokens) {
            count++;
            if (count > pageSize) {
                break;
            }
        }
        expect(count).toBeGreaterThan(pageSize);
    });

    it('should manage webhook lifecycle', async () => {
        const client = getManagementClient();

        const url = "https://echo.flock-dev.com/" + randomUUID();
        const webhookId = await createWebhook(client, url);
        await getAndValidateWebhookUrl(client, webhookId, url);

        await sleep(2000); // Required to avoid error `The webhook subscription is undergoing another concurrent operation. Please wait a few seconds, then try again.`

        const updateUrl = "https://echo.flock-dev.com/" + randomUUID();
        await updateWebhook(client, webhookId, updateUrl);
        await getAndValidateWebhookUrl(client, webhookId, updateUrl);

        await sleep(2000);

        await client.webhooks.delete(webhookId); // Required to avoid error `The webhook subscription is undergoing another concurrent operation. Please wait a few seconds, then try again.`

        try {
            await client.webhooks.get(webhookId);
            fail('Should have raised a 404 for webhook not found');
        } catch (err) {
            expect(err).toBeInstanceOf(NotFoundError);
        }
    }, 10000)
});
