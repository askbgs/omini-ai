'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm, type DefaultValues, type FieldValues, type Path } from 'react-hook-form';
import type { z } from 'zod';
import { ApiError } from './api';

/** One form: shared Zod validation, server field errors shown on the right input, and submit state. */
export function useApiForm<I extends FieldValues, R = void>(options: {
  schema: z.ZodType<unknown, I>;
  defaultValues: DefaultValues<I>;
  submit: (values: I) => Promise<R>;
  onSuccess?: (result: R, values: I) => void | Promise<void>;
}) {
  const form = useForm<I>({ resolver: zodResolver(options.schema as never) as never, defaultValues: options.defaultValues });
  const mutation = useMutation({
    mutationFn: options.submit,
    onSuccess: options.onSuccess,
    onError: (error) => {
      if (!(error instanceof ApiError) || !Array.isArray(error.details)) return;
      for (const d of error.details as { field: string; message: string }[]) {
        if (d.field in form.getValues()) form.setError(d.field as Path<I>, { message: d.message });
      }
    },
  });
  return {
    ...form,
    mutation,
    onSubmit: form.handleSubmit((values) => mutation.mutate(values as unknown as I)),
    field: (name: Path<I>) => ({ ...form.register(name), error: form.formState.errors[name]?.message as string | undefined }),
  };
}
