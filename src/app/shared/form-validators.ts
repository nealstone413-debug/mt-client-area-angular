import {AbstractControl, ValidationErrors, ValidatorFn} from '@angular/forms';

export const nonBlank: ValidatorFn = (control: AbstractControl): ValidationErrors | null =>
  typeof control.value === 'string' && control.value.trim().length > 0 ? null : {required: true};

export const emailAddress: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const value = typeof control.value === 'string' ? control.value.trim() : '';
  return value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? {email: true} : null;
};
