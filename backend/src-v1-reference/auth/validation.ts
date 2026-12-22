import { ValidationError, ValidationPipe } from '@nestjs/common';
import { validation } from './errors';

function flatten(errors: ValidationError[], prefix = ''): { field: string; message: string }[] {
  return errors.flatMap((e) => {
    const path = prefix ? `${prefix}.${e.property}` : e.property;
    const own = Object.values(e.constraints ?? {}).map((message) => ({ field: path, message }));
    return [...own, ...flatten(e.children ?? [], path)];
  });
}

/** ValidationPipe that answers 422 VALIDATION_ERROR with fields[] as in the OpenAPI contract. */
export const createValidationPipe = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => validation('Validation failed', flatten(errors)),
  });
