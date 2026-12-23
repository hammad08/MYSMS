import { afterClass } from './class-name';

it.each([
  ['5', '5'], ['Class 5', '5'], ['class 10 Boys', '10 Boys'], ['Class 5-A', '5-A'], ['Class Six', 'Six'], ['جماعت 5', '5'], ['Nursery', 'Nursery'],
  ['Class of 2030', 'Class of 2030'], ['Class', 'Class'], ['Classic', 'Classic'],
])('"Class ..." with %s says %s', (name, said) => expect(afterClass(name)).toBe(said));
