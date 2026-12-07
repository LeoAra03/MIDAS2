.PHONY: clean-test-orders clean-test-orders-dry test-unit test-agent lint typecheck

# Limpieza idempotente de órdenes sintéticas (protege manual_test_001 y cualquier mpPaymentId no nulo).
clean-test-orders:
	bash ops/clean-test-orders.sh --apply

clean-test-orders-dry:
	bash ops/clean-test-orders.sh --dry-run

test-unit:
	npm run test:unit

test-agent:
	npm run test:agent

lint:
	npm run lint

typecheck:
	npm run typecheck
