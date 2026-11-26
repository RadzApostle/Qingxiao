const l = () => ({ child: () => l(), level: 'silent' })
export default l
